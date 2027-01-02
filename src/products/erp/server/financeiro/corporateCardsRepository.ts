// Fatura do cartão de crédito da empresa (o cartão que o banco já emitiu; o ERP não emite cartão): compras à vista ou
// parceladas caem na fatura do mês pelo dia de fechamento, lançadas à mão ou importadas do arquivo da fatura (OFX ou
// CSV do banco); fechar a fatura cria uma conta a pagar ao emissor com rateio por categoria.
// Como no Conta Azul, o cartão é uma conta financeira do tipo 'cartao' (conta_cartao_id): a fatura abre a partir dela.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'
import { exigirRegra } from '../core/exigirRegra'
import { erpToday } from '../core/businessDate'
import { validarFechamentoFatura } from '../../regras/contas-bancarias'
import { createManualPayableRecord } from './receivablesPayablesRepository'
import { changeManualFinancialTitle, releaseCardInvoice } from '../core/crudRepository'
import { parseCsvTransactions, parseOfxTransactions, type CsvMapping } from './bankImportRepository'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
const id = z.coerce.number().int().positive()
const round = (value: number) => Math.round(value * 100) / 100

export const cardSchema = z.object({
  nome: z.string().trim().min(2).max(80), final: z.string().regex(/^\d{4}$/).nullable().optional(), emissor_id: id,
  dia_fechamento: z.number().int().min(1).max(28), dia_vencimento: z.number().int().min(1).max(28), limite: z.number().positive().nullable().optional(),
  conta_financeira_id: id.nullable().optional(), categoria_padrao_id: id.nullable().optional(), ativo: z.boolean().optional(),
  conta_cartao_id: id.nullable().optional(),
}).strict()
export const cardEntrySchema = z.object({
  cartao_id: id, data: isoDate, descricao: z.string().trim().min(1).max(200), valor: z.number().refine(value => value !== 0 && Math.abs(value) < 1e10, 'Valor inválido.'),
  categoria_id: id.nullable().optional(), centro_custo_id: id.nullable().optional(), parcelas: z.number().int().min(1).max(48).default(1),
}).strict()
export const cardInvoiceCloseSchema = z.object({ cartao_id: id, competencia: z.string().regex(/^\d{4}-\d{2}$/, 'Mês inválido.'), total_banco: z.number().min(0).nullable().optional() }).strict()

export const cardImportSchema = z.object({
  cartao_id: id, competencia: z.string().regex(/^\d{4}-\d{2}$/, 'Mês inválido.'), formato: z.enum(['ofx', 'csv']), conteudo: z.string().min(10).max(2_000_000),
  mapeamento: z.object({
    separador: z.string().max(1).optional(), linhas_ignorar: z.number().int().min(0).max(50).optional(), formato_data: z.enum(['dd/mm/aaaa', 'aaaa-mm-dd']).optional(),
    decimal: z.enum([',', '.']).optional(), coluna_data: z.string().min(1).max(80), coluna_descricao: z.string().min(1).max(80), coluna_valor: z.string().max(80).optional(),
    coluna_credito: z.string().max(80).optional(), coluna_debito: z.string().max(80).optional(),
  }).strict().optional(),
  compras_negativas: z.boolean().optional(),
  simular: z.boolean().optional(),
}).strict()

/** Linhas da fatura do arquivo do banco: compras viram valor positivo, estornos negativo; o pagamento da fatura anterior fica de fora. */
export function cardInvoiceLines(input: Pick<z.infer<typeof cardImportSchema>, 'formato' | 'conteudo' | 'mapeamento' | 'compras_negativas'>) {
  if (input.formato === 'csv' && !input.mapeamento) throw new ErpDomainError('VALIDATION_ERROR', 'Informe as colunas do CSV (data, descrição e valor).', 400)
  let raw
  try { raw = input.formato === 'csv' ? parseCsvTransactions(input.conteudo, input.mapeamento as CsvMapping) : parseOfxTransactions(input.conteudo) }
  catch (error) { throw new ErpDomainError('VALIDATION_ERROR', error instanceof Error ? error.message : 'Arquivo inválido.', 400) }
  // No OFX do cartão a compra vem negativa (débito); no CSV costuma vir positiva.
  const negative = input.compras_negativas ?? input.formato === 'ofx'
  const lines = [], ignored = []
  for (const t of raw) {
    const signed = t.type === 'credito' ? t.amount : -t.amount
    const valor = round(negative ? -signed : signed)
    const descricao = t.description.trim().slice(0, 200) || 'Compra no cartão'
    if (valor < 0 && /pagamento|pgto|pag\s*fatura|payment/i.test(descricao)) { ignored.push({ data: t.date, descricao, valor, motivo: 'pagamento da fatura' }); continue }
    lines.push({ id_externo: t.externalId.slice(0, 200), data: t.date, descricao, valor })
  }
  return { lines, ignored }
}

/** Importa a fatura do arquivo do banco na competência escolhida (a fatura ainda aberta). Repetir o arquivo não duplica. */
export async function importCardInvoice(company: number, actor: number, input: z.infer<typeof cardImportSchema>) {
  context(company, actor)
  const { lines, ignored } = cardInvoiceLines(input)
  if (!lines.length) throw new ErpDomainError('VALIDATION_ERROR', 'Nenhuma compra encontrada no arquivo.', 400)
  const month = `${input.competencia}-01`
  return withTransaction(async client => {
    const card = await cardFor(client, company, input.cartao_id)
    if (!card.ativo) throw new ErpDomainError('INVALID_STATE', 'Cartão inativo.', 409)
    const closed = (await client.query(`SELECT 1 FROM erp.cartoes_faturas WHERE empresa_id = $1 AND cartao_id = $2 AND competencia = $3 AND status <> 'cancelada'`, [company, input.cartao_id, month])).rows[0]
    if (closed) throw new ErpDomainError('INVALID_STATE', `A fatura de ${input.competencia.slice(5, 7)}/${input.competencia.slice(0, 4)} já foi fechada.`, 409)
    const existing = new Set((await client.query(`SELECT id_externo FROM erp.cartoes_lancamentos WHERE empresa_id = $1 AND cartao_id = $2 AND id_externo = ANY($3::text[]) AND excluido_em IS NULL`,
      [company, input.cartao_id, lines.map(line => line.id_externo)])).rows.map(row => String(row.id_externo)))
    const fresh = lines.filter(line => !existing.has(line.id_externo))
    const total = round(fresh.reduce((sum, line) => sum + line.valor, 0))
    if (input.simular) return { simulado: true, competencia: input.competencia, novos: fresh.length, ja_importados: lines.length - fresh.length, total, linhas: fresh.slice(0, 200), ignorados: ignored }
    const ids: string[] = []
    for (const line of fresh) {
      const row = (await client.query(`INSERT INTO erp.cartoes_lancamentos(empresa_id, cartao_id, data, descricao, valor, categoria_id, competencia_fatura, id_externo, criado_por)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`,
      [company, input.cartao_id, line.data, line.descricao, line.valor, card.categoria_padrao_id ?? null, month, line.id_externo, actor])).rows[0]
      if (row) ids.push(String(row.id))
    }
    return { competencia: input.competencia, importados: ids.length, ja_importados: lines.length - fresh.length, total, ids, ignorados: ignored }
  })
}

/** Mês da fatura (primeiro dia) de uma compra: depois do fechamento, vai para a fatura seguinte. */
export function invoiceMonth(date: string, closingDay: number, offset = 0) {
  const [year, month, day] = date.split('-').map(Number)
  const base = new Date(Date.UTC(year, month - 1 + (day > closingDay ? 1 : 0) + offset, 1))
  return base.toISOString().slice(0, 10)
}
/** Divide o valor em parcelas iguais; a diferença de centavos fica na primeira. */
export function splitInstallments(total: number, count: number) {
  const base = Math.trunc(total / count * 100) / 100
  const values = Array.from({ length: count }, () => base)
  values[0] = round(total - base * (count - 1))
  return values
}
const dayOf = (month: string, day: number) => `${month.slice(0, 8)}${String(day).padStart(2, '0')}`
const addMonth = (month: string, offset: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10) }

export async function listCards(company: number, month?: string) {
  context(company)
  const [cards, entries, invoices] = await Promise.all([
    runQuery<Row>(`SELECT c.*, e.nome AS emissor FROM erp.cartoes_corporativos c JOIN erp.entidades e ON e.empresa_id = c.empresa_id AND e.id = c.emissor_id WHERE c.empresa_id = $1 ORDER BY c.ativo DESC, c.nome`, [company]),
    runQuery<Row>(`SELECT l.*, l.data::text AS data_texto, l.competencia_fatura::text AS competencia, cat.nome AS categoria FROM erp.cartoes_lancamentos l
      LEFT JOIN erp.categorias cat ON cat.empresa_id = l.empresa_id AND cat.id = l.categoria_id
      WHERE l.empresa_id = $1 AND l.excluido_em IS NULL AND l.competencia_fatura >= date_trunc('month', coalesce($2::date, erp.hoje())) - interval '3 months'
      ORDER BY l.data DESC, l.id DESC LIMIT 2000`, [company, month ? `${month}-01` : null]),
    runQuery<Row>(`SELECT f.*, f.competencia::text AS competencia_texto, f.vencimento_em::text AS vencimento, cp.status AS conta_status FROM erp.cartoes_faturas f
      LEFT JOIN erp.contas_pagar cp ON cp.empresa_id = f.empresa_id AND cp.id = f.conta_pagar_id
      WHERE f.empresa_id = $1 AND f.status <> 'cancelada' ORDER BY f.competencia DESC LIMIT 200`, [company]),
  ])
  return {
    cartoes: cards.map(row => ({ id: String(row.id), nome: String(row.nome), final: row.final ?? null, emissor_id: String(row.emissor_id), emissor: String(row.emissor), dia_fechamento: Number(row.dia_fechamento),
      dia_vencimento: Number(row.dia_vencimento), limite: row.limite == null ? null : Number(row.limite), conta_financeira_id: row.conta_financeira_id == null ? null : String(row.conta_financeira_id),
      categoria_padrao_id: row.categoria_padrao_id == null ? null : String(row.categoria_padrao_id), ativo: Boolean(row.ativo),
      conta_cartao_id: row.conta_cartao_id == null ? null : String(row.conta_cartao_id),
      em_aberto: round(entries.filter(entry => String(entry.cartao_id) === String(row.id) && entry.fatura_id == null).reduce((sum, entry) => sum + Number(entry.valor), 0)) })),
    lancamentos: entries.map(row => ({ id: String(row.id), cartao_id: String(row.cartao_id), data: String(row.data_texto), descricao: String(row.descricao), valor: Number(row.valor),
      categoria_id: row.categoria_id == null ? null : String(row.categoria_id), categoria: row.categoria ?? null, competencia: String(row.competencia).slice(0, 7), parcela: Number(row.parcela),
      parcelas: Number(row.parcelas), fatura_id: row.fatura_id == null ? null : String(row.fatura_id) })),
    faturas: invoices.map(row => ({ id: String(row.id), cartao_id: String(row.cartao_id), competencia: String(row.competencia_texto).slice(0, 7), vencimento: String(row.vencimento), total: Number(row.total),
      total_banco: row.total_banco == null ? null : Number(row.total_banco), diferenca: row.total_banco == null ? null : round(Number(row.total_banco) - Number(row.total)),
      conta_pagar_id: row.conta_pagar_id == null ? null : String(row.conta_pagar_id), paga: row.conta_status === 'pago' })),
  }
}

export async function saveCard(company: number, actor: number, input: z.infer<typeof cardSchema>, cardId?: number) {
  context(company, actor)
  return withTransaction(async client => {
    const issuer = (await client.query('SELECT id FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND eh_fornecedor AND excluido_em IS NULL', [company, input.emissor_id])).rows[0]
    if (!issuer) throw new ErpDomainError('VALIDATION_ERROR', 'O emissor do cartão precisa estar cadastrado como fornecedor.', 422)
    const current = cardId === undefined ? null : (await client.query('SELECT conta_cartao_id FROM erp.cartoes_corporativos WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [company, cardId])).rows[0] as Row | undefined
    if (cardId !== undefined && !current) throw new ErpDomainError('NOT_FOUND', 'Cartão não encontrado.', 404)
    // A conta do tipo cartão: a informada (criada em Contas financeiras), a que o cartão já tem, ou uma nova.
    let account = input.conta_cartao_id ?? (current?.conta_cartao_id == null ? null : Number(current.conta_cartao_id))
    if (account != null) {
      const found = (await client.query(`SELECT tipo, (SELECT id FROM erp.cartoes_corporativos c WHERE c.empresa_id = f.empresa_id AND c.conta_cartao_id = f.id) AS cartao_id
        FROM erp.contas_financeiras f WHERE f.empresa_id = $1 AND f.id = $2 AND f.excluido_em IS NULL`, [company, account])).rows[0] as Row | undefined
      if (!found || found.tipo !== 'cartao') throw new ErpDomainError('VALIDATION_ERROR', 'A conta precisa ser uma conta financeira do tipo cartão de crédito.', 422)
      if (found.cartao_id != null && Number(found.cartao_id) !== cardId) throw new ErpDomainError('VALIDATION_ERROR', 'Esta conta já está ligada a outro cartão.', 422)
      await client.query('UPDATE erp.contas_financeiras SET nome = $3, ativo = $4, atualizado_por = $5 WHERE empresa_id = $1 AND id = $2', [company, account, input.nome, input.ativo ?? true, actor])
    } else {
      const issuerName = (await client.query('SELECT nome FROM erp.entidades WHERE empresa_id = $1 AND id = $2', [company, input.emissor_id])).rows[0]?.nome
      account = Number((await client.query(`INSERT INTO erp.contas_financeiras(empresa_id, nome, tipo, banco, ativo, criado_por) VALUES ($1,$2,'cartao',$3,$4,$5) RETURNING id`,
        [company, input.nome, issuerName ? String(issuerName).slice(0, 120) : null, input.ativo ?? true, actor])).rows[0].id)
    }
    const values = [company, input.nome, input.final ?? null, input.emissor_id, input.dia_fechamento, input.dia_vencimento, input.limite ?? null, input.conta_financeira_id ?? null, input.categoria_padrao_id ?? null, input.ativo ?? true, account]
    const row = cardId === undefined
      ? (await client.query(`INSERT INTO erp.cartoes_corporativos(empresa_id, nome, final, emissor_id, dia_fechamento, dia_vencimento, limite, conta_financeira_id, categoria_padrao_id, ativo, conta_cartao_id, criado_por)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [...values, actor])).rows[0]
      : (await client.query(`UPDATE erp.cartoes_corporativos SET nome=$2, final=$3, emissor_id=$4, dia_fechamento=$5, dia_vencimento=$6, limite=$7, conta_financeira_id=$8, categoria_padrao_id=$9, ativo=$10, conta_cartao_id=$11
          WHERE empresa_id=$1 AND id=$12 RETURNING id`, [...values, cardId])).rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Cartão não encontrado.', 404)
    return { id: String(row.id), conta_cartao_id: String(account) }
  })
}

async function cardFor(client: SQLClient, company: number, cardId: number) {
  const card = (await client.query('SELECT * FROM erp.cartoes_corporativos WHERE empresa_id = $1 AND id = $2', [company, cardId])).rows[0] as Row | undefined
  if (!card) throw new ErpDomainError('NOT_FOUND', 'Cartão não encontrado.', 404)
  return card
}

/** Compra (ou estorno, valor negativo) no cartão; parcelada, cada parcela vai para uma fatura. */
export async function addCardEntry(company: number, actor: number, input: z.infer<typeof cardEntrySchema>) {
  context(company, actor)
  return withTransaction(async client => {
    const card = await cardFor(client, company, input.cartao_id)
    if (!card.ativo) throw new ErpDomainError('INVALID_STATE', 'Cartão inativo.', 409)
    const values = input.valor < 0 ? [input.valor] : splitInstallments(input.valor, input.parcelas)
    const ids: string[] = []
    const group = randomUUID()
    for (const [index, value] of values.entries()) {
      const month = invoiceMonth(input.data, Number(card.dia_fechamento), index)
      const closed = (await client.query(`SELECT 1 FROM erp.cartoes_faturas WHERE empresa_id = $1 AND cartao_id = $2 AND competencia = $3 AND status <> 'cancelada'`, [company, input.cartao_id, month])).rows[0]
      if (closed) throw new ErpDomainError('INVALID_STATE', `A fatura de ${month.slice(5, 7)}/${month.slice(0, 4)} já foi fechada. Lance a compra com outra data ou reabra a fatura.`, 409)
      const row = (await client.query(`INSERT INTO erp.cartoes_lancamentos(empresa_id, cartao_id, data, descricao, valor, categoria_id, centro_custo_id, competencia_fatura, parcela, parcelas, grupo, criado_por)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [company, input.cartao_id, input.data, values.length > 1 ? `${input.descricao} (${index + 1}/${values.length})` : input.descricao, value,
        input.categoria_id ?? card.categoria_padrao_id ?? null, input.centro_custo_id ?? null, month, index + 1, values.length, group, actor])).rows[0]
      ids.push(String(row.id))
    }
    return { ids }
  })
}

export async function removeCardEntry(company: number, actor: number, entryId: number) {
  context(company, actor)
  const [row] = await runQuery<Row>(`UPDATE erp.cartoes_lancamentos SET excluido_em = now() WHERE empresa_id = $1 AND id = $2 AND fatura_id IS NULL AND excluido_em IS NULL RETURNING id`, [company, entryId])
  if (!row) throw new ErpDomainError('INVALID_STATE', 'Lançamento não encontrado ou já está numa fatura fechada.', 409)
  return { id: String(row.id), excluido: true }
}

/** Fecha a fatura do mês: soma os lançamentos e cria a conta a pagar ao emissor, com rateio por categoria. */
export async function closeCardInvoice(company: number, actor: number, input: z.infer<typeof cardInvoiceCloseSchema>) {
  context(company, actor)
  return withTransaction(async client => {
    const card = await cardFor(client, company, input.cartao_id)
    exigirRegra(validarFechamentoFatura({ competencia: input.competencia, hoje: erpToday() }))
    const month = `${input.competencia}-01`
    const entries = (await client.query(`SELECT * FROM erp.cartoes_lancamentos WHERE empresa_id = $1 AND cartao_id = $2 AND competencia_fatura = $3 AND excluido_em IS NULL AND fatura_id IS NULL FOR UPDATE`,
      [company, input.cartao_id, month])).rows as Row[]
    if (!entries.length) throw new ErpDomainError('VALIDATION_ERROR', 'Nenhum lançamento nesta fatura.', 422)
    const total = round(entries.reduce((sum, entry) => sum + Number(entry.valor), 0))
    if (total <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'O total da fatura precisa ser maior que zero.', 422)
    for (const entry of entries) entry.categoria_id = entry.categoria_id ?? card.categoria_padrao_id ?? null
    if (entries.some(entry => !entry.categoria_id)) throw new ErpDomainError('VALIDATION_ERROR', 'Classifique todos os lançamentos (categoria) ou defina a categoria padrão do cartão antes de fechar a fatura.', 422)
    const byCategory = new Map<string, { categoria_id: number; centro_custo_id: number | null; valor: number }>()
    for (const entry of entries) {
      const key = `${entry.categoria_id}:${entry.centro_custo_id ?? ''}`
      const current = byCategory.get(key) ?? { categoria_id: Number(entry.categoria_id), centro_custo_id: entry.centro_custo_id == null ? null : Number(entry.centro_custo_id), valor: 0 }
      current.valor = round(current.valor + Number(entry.valor)); byCategory.set(key, current)
    }
    const allocations = [...byCategory.values()].filter(item => item.valor !== 0)
    if (allocations.some(item => item.valor < 0)) throw new ErpDomainError('VALIDATION_ERROR', 'Uma categoria ficou com total negativo (estorno maior que as compras). Ajuste a categoria do estorno.', 422)
    const drift = round(total - allocations.reduce((sum, item) => sum + item.valor, 0)); if (drift) allocations[0].valor = round(allocations[0].valor + drift)
    const main = [...allocations].sort((a, b) => b.valor - a.valor)[0]
    const due = dayOf(addMonth(month, Number(card.dia_vencimento) <= Number(card.dia_fechamento) ? 1 : 0), Number(card.dia_vencimento))
    const closing = dayOf(month, Number(card.dia_fechamento))
    const key = `fatura-cartao:${input.cartao_id}:${input.competencia}:${Date.now()}`
    await createManualPayableRecord(client, { tenantId: company, actorId: actor, entityId: 'contas-a-pagar', idempotencyKey: key, values: {
      fornecedor_id: card.emissor_id, descricao: `Fatura ${card.nome}${card.final ? ` final ${card.final}` : ''} ${input.competencia.slice(5, 7)}/${input.competencia.slice(0, 4)}`,
      valor_total: total, categoria_id: main.categoria_id, data_competencia: closing, data_emissao: closing, data_vencimento: due,
      conta_financeira_id: card.conta_financeira_id ?? null, rateios: allocations.length > 1 ? allocations : [],
    } })
    const payable = (await client.query('SELECT id FROM erp.contas_pagar WHERE empresa_id = $1 AND chave_idempotencia = $2', [company, key])).rows[0]
    const invoice = (await client.query(`INSERT INTO erp.cartoes_faturas(empresa_id, cartao_id, competencia, fechamento_em, vencimento_em, total, total_banco, conta_pagar_id, fechada_por)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [company, input.cartao_id, month, closing, due, total, input.total_banco ?? null, payable?.id ?? null, actor])).rows[0]
    await client.query('UPDATE erp.cartoes_lancamentos SET fatura_id = $3 WHERE empresa_id = $1 AND id = ANY($2::bigint[])', [company, entries.map(entry => entry.id), invoice.id])
    return { fatura_id: String(invoice.id), conta_pagar_id: payable ? String(payable.id) : null, total, vencimento: due, diferenca: input.total_banco == null ? null : round(input.total_banco - total) }
  })
}

/** Confere a fatura com o total do banco (a diferença aparece na tela). */
export async function checkCardInvoice(company: number, actor: number, invoiceId: number, totalBank: number | null) {
  context(company, actor)
  const [row] = await runQuery<Row>('UPDATE erp.cartoes_faturas SET total_banco = $3 WHERE empresa_id = $1 AND id = $2 AND status <> \'cancelada\' RETURNING id, total', [company, invoiceId, totalBank])
  if (!row) throw new ErpDomainError('NOT_FOUND', 'Fatura não encontrada.', 404)
  return { id: String(row.id), diferenca: totalBank == null ? null : round(totalBank - Number(row.total)) }
}

/**
 * CB-25: reabre a fatura fechada: exclui a conta a pagar dela e solta as compras, que podem ser corrigidas antes de fechar de
 * novo. Com pagamento em vigor, a exclusão é recusada (estorne antes). Serve também à fatura cuja conta já tinha sido excluída.
 */
export async function reopenCardInvoice(company: number, actor: number, invoiceId: number) {
  context(company, actor)
  return withTransaction(async client => {
    const invoice = (await client.query(`SELECT f.id, f.conta_pagar_id, cp.id AS conta FROM erp.cartoes_faturas f
      LEFT JOIN erp.contas_pagar cp ON cp.empresa_id = f.empresa_id AND cp.id = f.conta_pagar_id AND cp.excluido_em IS NULL AND cp.status <> 'cancelado'
      WHERE f.empresa_id = $1 AND f.id = $2 AND f.status <> 'cancelada' FOR UPDATE OF f`, [company, invoiceId])).rows[0] as Row | undefined
    if (!invoice) throw new ErpDomainError('NOT_FOUND', 'Fatura não encontrada ou já reaberta.', 404)
    if (invoice.conta != null) await changeManualFinancialTitle(client, company, actor, 'pagar', Number(invoice.conta), { motivo: 'Fatura do cartão reaberta' }, true, 'api')
    else await releaseCardInvoice(client, company, invoiceId)
    return { id: String(invoiceId), reaberta: true }
  })
}
