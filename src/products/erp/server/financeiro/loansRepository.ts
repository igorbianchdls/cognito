// Empréstimos e financiamentos: cronograma Price (parcela fixa) ou SAC (amortização fixa). Cada parcela vira uma
// conta a pagar ao credor com rateio: amortização numa categoria fora da DRE e juros no resultado financeiro.
import { z } from 'zod'
import { runQuery, withTransaction } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'
import { createManualPayableRecord } from './receivablesPayablesRepository'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
const id = z.coerce.number().int().positive()
const round = (value: number) => Math.round(value * 100) / 100

export const loanSchema = z.object({
  chave_operacao: z.string().uuid(),
  descricao: z.string().trim().min(2).max(120), tipo: z.enum(['emprestimo', 'financiamento']).default('emprestimo'), credor_id: id,
  valor_principal: z.number().positive().max(1e11), taxa_mensal: z.number().min(0).max(30), parcelas: z.number().int().min(1).max(480),
  sistema: z.enum(['price', 'sac']).default('price'), data_contratacao: isoDate, primeiro_vencimento: isoDate,
  conta_financeira_id: id.nullable().optional(), categoria_amortizacao_id: id.nullable().optional(), categoria_juros_id: id.nullable().optional(),
  observacoes: z.string().trim().max(1000).optional(),
}).strict()
export const loanPreviewSchema = loanSchema.pick({ valor_principal: true, taxa_mensal: true, parcelas: true, sistema: true, primeiro_vencimento: true })

const addMonths = (date: string, months: number) => {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}

/** Cronograma: parcela, amortização, juros e saldo devedor depois de cada pagamento. A última zera o saldo. */
export function loanSchedule(input: { valor_principal: number; taxa_mensal: number; parcelas: number; sistema: 'price' | 'sac'; primeiro_vencimento: string }) {
  const rate = input.taxa_mensal / 100
  const n = input.parcelas
  let balance = input.valor_principal
  const fixed = input.sistema === 'price' ? (rate === 0 ? input.valor_principal / n : input.valor_principal * rate / (1 - Math.pow(1 + rate, -n))) : 0
  return Array.from({ length: n }, (_, index) => {
    const interest = round(balance * rate)
    let amortization = input.sistema === 'price' ? round(fixed - interest) : round(input.valor_principal / n)
    if (index === n - 1) amortization = round(balance)
    balance = round(balance - amortization)
    return { numero: index + 1, vencimento: addMonths(input.primeiro_vencimento, index), amortizacao: amortization, juros: interest, parcela: round(amortization + interest), saldo_devedor: Math.max(balance, 0) }
  })
}

export async function listLoans(company: number) {
  context(company)
  const [loans, installments] = await Promise.all([
    runQuery<Row>(`SELECT l.*, l.data_contratacao::text AS contratacao, l.primeiro_vencimento::text AS primeiro, e.nome AS credor FROM erp.emprestimos l
      JOIN erp.entidades e ON e.empresa_id = l.empresa_id AND e.id = l.credor_id WHERE l.empresa_id = $1 ORDER BY l.status, l.data_contratacao DESC, l.id DESC`, [company]),
    runQuery<Row>(`SELECT p.*, p.vencimento::text AS vencimento_texto, coalesce(cp.status, 'aberto') AS conta_status FROM erp.emprestimos_parcelas p
      LEFT JOIN erp.contas_pagar cp ON cp.empresa_id = p.empresa_id AND cp.id = p.conta_pagar_id
      WHERE p.empresa_id = $1 ORDER BY p.emprestimo_id, p.numero`, [company]),
  ])
  return { records: loans.map(loan => {
    const rows = installments.filter(row => String(row.emprestimo_id) === String(loan.id)).map(row => ({ numero: Number(row.numero), vencimento: String(row.vencimento_texto),
      amortizacao: Number(row.amortizacao), juros: Number(row.juros), parcela: round(Number(row.amortizacao) + Number(row.juros)), saldo_devedor: Number(row.saldo_devedor),
      paga: row.conta_status === 'pago', cancelada: row.conta_status === 'cancelado', conta_pagar_id: row.conta_pagar_id == null ? null : String(row.conta_pagar_id) }))
    const open = rows.filter(row => !row.paga && !row.cancelada)
    return { id: String(loan.id), descricao: String(loan.descricao), tipo: String(loan.tipo), credor: String(loan.credor), valor_principal: Number(loan.valor_principal), taxa_mensal: Number(loan.taxa_mensal),
      parcelas: Number(loan.parcelas), sistema: String(loan.sistema), data_contratacao: String(loan.contratacao), status: open.length || rows.length === 0 ? String(loan.status) : 'quitado',
      pagas: rows.filter(row => row.paga).length, saldo_devedor: round(open.reduce((sum, row) => sum + row.amortizacao, 0)), juros_a_pagar: round(open.reduce((sum, row) => sum + row.juros, 0)),
      proxima: open[0] ?? null, cronograma: rows }
  }) }
}

/** Contrata: grava o empréstimo e cria uma conta a pagar por parcela (amortização fora da DRE, juros no resultado). */
export async function createLoan(company: number, actor: number, raw: z.input<typeof loanSchema>) {
  context(company, actor)
  const input = loanSchema.parse(raw)
  if (input.primeiro_vencimento < input.data_contratacao) throw new ErpDomainError('VALIDATION_ERROR', 'O primeiro vencimento não pode ser antes da contratação.', 422)
  return withTransaction(async client => {
    const existing = (await client.query(`SELECT emprestimo_id FROM erp.emprestimos_parcelas p JOIN erp.contas_pagar c ON c.empresa_id = p.empresa_id AND c.id = p.conta_pagar_id
      WHERE p.empresa_id = $1 AND c.chave_idempotencia = $2 LIMIT 1`, [company, `emprestimo:${input.chave_operacao}:1`])).rows[0]
    if (existing) return { id: String(existing.emprestimo_id), repetido: true }
    const credor = (await client.query('SELECT id, nome FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_fornecedor AND excluido_em IS NULL', [company, input.credor_id])).rows[0]
    if (!credor) throw new ErpDomainError('VALIDATION_ERROR', 'O credor (banco) precisa estar cadastrado como fornecedor.', 422)
    const amortCategory = input.categoria_amortizacao_id ?? Number((await client.query(`SELECT erp.categoria_financeira_padrao(e.empresa_id, 'amortizacao') AS id FROM (SELECT $1::bigint AS empresa_id) e`, [company])).rows[0].id)
    const interestCategory = input.categoria_juros_id ?? Number((await client.query(`SELECT erp.categoria_financeira_padrao(e.empresa_id, 'juros') AS id FROM (SELECT $1::bigint AS empresa_id) e`, [company])).rows[0].id)
    const outside = (await client.query('SELECT fora_dre FROM erp.categorias WHERE empresa_id = $1 AND id = $2', [company, amortCategory])).rows[0]
    if (!outside) throw new ErpDomainError('VALIDATION_ERROR', 'Categoria da amortização não encontrada.', 422)
    if (!outside.fora_dre) throw new ErpDomainError('VALIDATION_ERROR', 'A amortização precisa de uma categoria marcada como "fora da DRE": pagar o principal não é despesa.', 422)
    const loan = (await client.query(`INSERT INTO erp.emprestimos(empresa_id, descricao, tipo, credor_id, valor_principal, taxa_mensal, parcelas, sistema, data_contratacao, primeiro_vencimento,
        conta_financeira_id, categoria_amortizacao_id, categoria_juros_id, observacoes, criado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
    [company, input.descricao, input.tipo, input.credor_id, input.valor_principal, input.taxa_mensal, input.parcelas, input.sistema, input.data_contratacao, input.primeiro_vencimento,
      input.conta_financeira_id ?? null, amortCategory, interestCategory, input.observacoes || null, actor])).rows[0]
    for (const row of loanSchedule(input)) {
      const key = `emprestimo:${input.chave_operacao}:${row.numero}`
      await createManualPayableRecord(client, { tenantId: company, actorId: actor, entityId: 'contas-a-pagar', idempotencyKey: key, values: {
        fornecedor_id: input.credor_id, descricao: `${input.descricao} · parcela ${row.numero}/${input.parcelas}`, valor_total: row.parcela,
        categoria_id: row.juros > 0 ? interestCategory : amortCategory, data_competencia: row.vencimento, data_emissao: input.data_contratacao, data_vencimento: row.vencimento,
        conta_financeira_id: input.conta_financeira_id ?? null,
        rateios: row.juros > 0 && row.amortizacao > 0 ? [{ categoria_id: amortCategory, valor: row.amortizacao }, { categoria_id: interestCategory, valor: row.juros }] : [],
      } })
      const payable = (await client.query('SELECT id FROM erp.contas_pagar WHERE empresa_id = $1 AND chave_idempotencia = $2', [company, key])).rows[0]
      await client.query(`INSERT INTO erp.emprestimos_parcelas(empresa_id, emprestimo_id, numero, vencimento, amortizacao, juros, saldo_devedor, conta_pagar_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [company, loan.id, row.numero, row.vencimento, row.amortizacao, row.juros, row.saldo_devedor, payable?.id ?? null])
    }
    return { id: String(loan.id) }
  })
}
