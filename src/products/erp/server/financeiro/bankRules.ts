import { runQuery, runWithErpTransactionClient, withTransaction, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { createManualFinancialTitle } from '../core/crudRepository'
import { createManagementOperation } from '../core/operationsRepository'
import { settlePayableInstallment, settleReceivableInstallment } from '../core/repository'
import { financialCompositionSql } from './financialComposition'

// Fase 2C: regras de lançamento do extrato e conferência de saldo extrato × ERP.
type Actor = { tenantId: number; actorId: number }
type Rule = { id: string; conta_financeira_id: string | null; nome: string; descricao_contem: string; tipo_transacao: 'credito' | 'debito'; categoria_id: string; entidade_id: string }

export async function listLaunchRules(tenantId: number) {
  return runQuery(
    `SELECT r.id::text, r.nome, r.conta_financeira_id::text, contas.nome AS conta, r.descricao_contem, r.tipo_transacao,
       r.categoria_id::text, c.nome AS categoria, r.entidade_id::text, e.nome AS entidade, r.ativo, r.versao
     FROM erp.regras_lancamento_bancario r
     LEFT JOIN erp.contas_financeiras contas ON contas.empresa_id = r.empresa_id AND contas.id = r.conta_financeira_id
     JOIN erp.categorias c ON c.empresa_id = r.empresa_id AND c.id = r.categoria_id
     JOIN erp.entidades e ON e.empresa_id = r.empresa_id AND e.id = r.entidade_id
     WHERE r.empresa_id = $1 AND r.excluido_em IS NULL ORDER BY r.nome`, [tenantId])
}

export async function saveLaunchRule(input: Actor & { id?: number; values: Record<string, unknown> }) {
  const v = input.values
  const type = v.tipo_transacao === 'credito' ? 'credito' : 'debito'
  const text = String(v.descricao_contem || '').trim()
  if (text.length < 3) throw new ErpDomainError('VALIDATION_ERROR', 'Informe ao menos 3 letras do texto que aparece na descrição do extrato.', 422)
  return withTransaction(async client => {
    // Débito vira despesa paga a um fornecedor; crédito vira receita recebida de um cliente.
    const category = await client.query('SELECT tipo FROM erp.categorias WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL', [input.tenantId, v.categoria_id])
    if (category.rows[0]?.tipo !== (type === 'debito' ? 'despesa' : 'receita')) throw new ErpDomainError('VALIDATION_ERROR', type === 'debito' ? 'Escolha uma categoria de despesa.' : 'Escolha uma categoria de receita.', 422)
    const entity = await client.query(`SELECT id FROM erp.entidades WHERE empresa_id = $1 AND id = $2 AND ${type === 'debito' ? 'eh_fornecedor' : 'eh_cliente'} AND excluido_em IS NULL`, [input.tenantId, v.entidade_id])
    if (!entity.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', type === 'debito' ? 'Escolha o fornecedor (ex.: o banco).' : 'Escolha o cliente (ex.: o banco).', 422)
    const params = [input.tenantId, v.conta_financeira_id || null, String(v.nome || text), text, type, v.categoria_id, v.entidade_id, v.ativo !== false, input.actorId]
    const result = input.id
      ? await client.query(`UPDATE erp.regras_lancamento_bancario SET conta_financeira_id = $2, nome = $3, descricao_contem = $4, tipo_transacao = $5,
          categoria_id = $6, entidade_id = $7, ativo = $8, atualizado_por = $9, versao = versao + 1
          WHERE empresa_id = $1 AND id = $10 AND excluido_em IS NULL RETURNING id::text`, [...params, input.id])
      : await client.query(`INSERT INTO erp.regras_lancamento_bancario (empresa_id, conta_financeira_id, nome, descricao_contem, tipo_transacao, categoria_id, entidade_id, ativo, criado_por, atualizado_por)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id::text`, params)
    if (!result.rows[0]) throw new ErpDomainError('NOT_FOUND', 'Regra não encontrada.', 404)
    return result.rows[0]
  })
}

export async function deleteLaunchRule(input: Actor & { id: number }) {
  const rows = await runQuery('UPDATE erp.regras_lancamento_bancario SET excluido_em = now(), ativo = false, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id::text',
    [input.tenantId, input.id, input.actorId])
  if (!rows[0]) throw new ErpDomainError('NOT_FOUND', 'Regra não encontrada.', 404)
  return { id: rows[0].id, excluida: true }
}

// Aplica as regras às transações pendentes (de uma importação ou da conta): cada transação que casa vira um título
// pago na conta do extrato e já conciliado. Uma falha numa transação não impede as demais.
export async function applyLaunchRules(input: Actor & { importId?: number; accountId?: number }) {
  const rules = await runQuery<Rule>(
    `SELECT id::text, conta_financeira_id::text, nome, descricao_contem, tipo_transacao, categoria_id::text, entidade_id::text
     FROM erp.regras_lancamento_bancario WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL ORDER BY length(descricao_contem) DESC, id`, [input.tenantId])
  type Note = { transacao_id: string; motivo: string }
  const failures: Note[] = [], toReconcile: Note[] = []
  if (!rules.length) return { lancadas: 0, falhas: failures, para_conciliar: toReconcile }
  const toleranceDays = await runQuery<{ conta: string | null; dias: number }>(
    'SELECT conta_financeira_id::text AS conta, tolerancia_dias AS dias FROM erp.regras_conciliacao_bancaria WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL', [input.tenantId])
  const daysFor = (account: string) => Number((toleranceDays.find(item => item.conta === account) ?? toleranceDays.find(item => !item.conta))?.dias ?? 5)
  // Lê as pendentes em páginas: as que nenhuma regra alcança não podem esconder as mais novas.
  const page = (after: { data: string; id: string } | null) => runQuery<{ id: string; conta_financeira_id: string; data: string; tipo: 'credito' | 'debito'; valor: string; descricao: string }>(
    `SELECT t.id::text, t.conta_financeira_id::text, t.data_transacao::text AS data, t.tipo, t.valor::text, t.descricao
     FROM erp.transacoes_bancarias t
     WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL
       AND ($2::bigint IS NULL OR t.importacao_bancaria_id = $2) AND ($3::bigint IS NULL OR t.conta_financeira_id = $3)
       AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = t.empresa_id AND i.transacao_bancaria_id = t.id AND i.desfeito_em IS NULL)
       AND ($4::date IS NULL OR (t.data_transacao, t.id) > ($4::date, $5::bigint))
     ORDER BY t.data_transacao, t.id LIMIT 2000`, [input.tenantId, input.importId ?? null, input.accountId ?? null, after?.data ?? null, after?.id ?? null])
  let launched = 0
  const claimed: string[] = []
  for (let batch = await page(null); batch.length; batch = batch.length < 2000 ? [] : await page(batch[batch.length - 1])) for (const transaction of batch) {
    const description = transaction.descricao.toLowerCase()
    const rule = rules.find(item => item.tipo_transacao === transaction.tipo && (!item.conta_financeira_id || item.conta_financeira_id === transaction.conta_financeira_id)
      && description.includes(item.descricao_contem.toLowerCase()))
    if (!rule) continue
    try {
      const didLaunch = await withTransaction(client => runWithErpTransactionClient(client, async () => {
        // Recheck after acquiring the lock: another worker may have completed the
        // transaction since the pending list was read. Keep real key conflicts visible.
        const pending = await client.query(`SELECT id FROM erp.transacoes_bancarias
          WHERE empresa_id=$1 AND id=$2 AND status='pendente' AND excluido_em IS NULL
          AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i
            WHERE i.empresa_id=$1 AND i.transacao_bancaria_id=$2 AND i.desfeito_em IS NULL)
          FOR UPDATE SKIP LOCKED`, [input.tenantId, transaction.id])
        if (!pending.rows.length) return false
        const side = transaction.tipo === 'debito' ? 'pagar' : 'receber', value = Number(transaction.valor)
        // Depois de desfeito, o lançamento pode ser refeito: cada tentativa tem a sua identificação.
        const base = `extrato:${transaction.id}`
        const attempts = await client.query(
          `SELECT (SELECT count(*) FROM erp.contas_${side} c WHERE c.empresa_id = $1 AND (c.chave_idempotencia = $2 OR starts_with(c.chave_idempotencia, $2 || ':')))
             + (SELECT count(*) FROM erp.pagamentos p WHERE p.empresa_id = $1 AND starts_with(p.chave_idempotencia, $2 || ':'))
             + (SELECT count(*) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = $1 AND i.transacao_bancaria_id = $3) AS total`, [input.tenantId, base, transaction.id])
        const attempt = Number(attempts.rows[0]?.total || 0)
        const key = attempt ? `${base}:r${attempt}` : base
        const reconcile = (paymentId: unknown) => createManagementOperation({ tenantId: input.tenantId, actorId: input.actorId, resource: 'conciliar-transacao', idempotencyKey: `${key}:conciliacao`,
          values: { transacao_bancaria_id: Number(transaction.id), pagamento_id: Number(paymentId), origem_conciliacao: 'sugerida' } })
        // CB-35: o título da tentativa anterior é aproveitado, para não lançar a mesma tarifa duas vezes. Pago, só religa; estornado, paga de novo.
        const previous = attempt ? (await client.query(
          `SELECT pp.id AS parcela_id, p.id AS pagamento_id FROM erp.contas_${side} c
           JOIN erp.contas_${side}_parcelas pp ON pp.empresa_id = c.empresa_id AND pp.conta_${side}_id = c.id AND pp.excluido_em IS NULL AND pp.status <> 'cancelado'
           LEFT JOIN erp.pagamentos p ON p.empresa_id = pp.empresa_id AND p.conta_${side}_parcela_id = pp.id AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL AND p.excluido_em IS NULL
           WHERE c.empresa_id = $1 AND (c.chave_idempotencia = $2 OR starts_with(c.chave_idempotencia, $2 || ':')) AND c.excluido_em IS NULL AND c.status <> 'cancelado'
           ORDER BY c.id DESC LIMIT 1`, [input.tenantId, base])).rows[0] : undefined
        // CB-48: dinheiro já registrado à mão nesta conta (baixa, adiantamento ou transferência) não é lançado de novo; a linha espera a conciliação.
        const known = previous ? null : await existingMovement(client, input.tenantId, transaction, daysFor(transaction.conta_financeira_id), claimed)
        if (known) {
          claimed.push(known.chave)
          toReconcile.push({ transacao_id: transaction.id, motivo: `"${transaction.descricao.slice(0, 40)}" de ${reais(value)} já tem ${known.descricao} registrado em ${dia(known.data)}. Concilie a linha com ele em vez de lançar outra vez.` })
          return false
        }
        // CB-54: a conta já está lançada e em aberto: o banco acabou de pagá-la. Lançar outra dobraria a despesa.
        const open = previous ? null : await openInstallment(client, input.tenantId, side, transaction, Number(rule.entidade_id), daysFor(transaction.conta_financeira_id), claimed)
        if (open) {
          claimed.push(open.chave)
          toReconcile.push({ transacao_id: transaction.id, motivo: `"${transaction.descricao.slice(0, 40)}" de ${reais(value)} parece ser a conta a ${side} em aberto "${open.descricao.slice(0, 60)}", de ${open.participante}, com vencimento em ${dia(open.vencimento)}. Registre a baixa dela e concilie a linha. Se for outro lançamento, registre à mão.` })
          return false
        }
        if (previous?.pagamento_id) { await reconcile(previous.pagamento_id); return true }
        const titleId = previous ? null : Number(await createManualFinancialTitle(client, input.tenantId, input.actorId, side, {
          [side === 'pagar' ? 'fornecedor_id' : 'cliente_id']: Number(rule.entidade_id), descricao: transaction.descricao.slice(0, 200),
          valor_total: value, data_competencia: transaction.data, data_emissao: transaction.data, categoria_id: Number(rule.categoria_id),
          conta_financeira_id: Number(transaction.conta_financeira_id), observacoes: `Lançado pela regra "${rule.nome}" a partir do extrato.`,
          parcelas: [{ data_vencimento: transaction.data, valor: value }],
        }, key, 'api'))
        const parcel = previous ? { rows: [{ id: previous.parcela_id }] } : await client.query(`SELECT id FROM erp.contas_${side}_parcelas WHERE empresa_id = $1 AND conta_${side}_id = $2 ORDER BY numero_parcela LIMIT 1`, [input.tenantId, titleId])
        const settle = side === 'pagar' ? settlePayableInstallment : settleReceivableInstallment
        const settled = await settle({ tenantId: input.tenantId, actorId: input.actorId, id: String(parcel.rows[0].id), idempotencyKey: `${key}:baixa`,
          values: { valor: value, data_pagamento: transaction.data, conta_financeira_id: Number(transaction.conta_financeira_id) } }) as unknown as { payment: { id: string } }
        await reconcile(settled.payment.id)
        return true
      }))
      if (didLaunch) launched += 1
    } catch (error) {
      failures.push({ transacao_id: transaction.id, motivo: error instanceof Error ? error.message : 'Falha ao lançar.' })
    }
  }
  return { lancadas: launched, falhas: failures, para_conciliar: toReconcile }
}

const reais = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (date: string) => date.split('-').reverse().join('/')

/** Movimento já registrado na conta, com o mesmo sentido e valor e ainda sem extrato, perto da data da linha. */
async function existingMovement(client: SQLClient, tenantId: number, line: { conta_financeira_id: string; data: string; tipo: 'credito' | 'debito'; valor: string }, days: number, claimed: string[]) {
  const { rows: [found] } = await client.query(
    `SELECT * FROM (
       SELECT 'p' || p.id AS chave, p.data_pagamento AS data, (CASE WHEN p.tipo = 'receber' THEN 'recebimento' ELSE 'pagamento' END) AS descricao
       FROM erp.pagamentos p WHERE p.empresa_id = $1 AND p.conta_financeira_id = $2 AND p.tipo = (CASE WHEN $3 = 'credito' THEN 'receber' ELSE 'pagar' END) AND p.valor_liquido = $4::numeric
         AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL AND p.excluido_em IS NULL
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = p.empresa_id AND i.pagamento_id = p.id AND i.desfeito_em IS NULL)
       UNION ALL
       SELECT 'a' || a.id, a.data_movimento, 'adiantamento' FROM erp.adiantamentos a
       WHERE a.empresa_id = $1 AND a.conta_financeira_id = $2 AND a.valor = $4::numeric AND a.tipo <> 'reversao' AND ((a.lado = 'receber') = (a.tipo = 'constituicao')) = ($3 = 'credito')
         AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = a.empresa_id AND i.adiantamento_id = a.id AND i.desfeito_em IS NULL)
       UNION ALL
       SELECT 't' || t.id, t.data_transferencia, 'transferência' FROM erp.transferencias_financeiras t
       WHERE t.empresa_id = $1 AND (CASE WHEN $3 = 'credito' THEN t.conta_destino_id ELSE t.conta_origem_id END) = $2 AND t.valor = $4::numeric AND t.status = 'concluida' AND t.excluido_em IS NULL
         AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens i JOIN erp.transacoes_bancarias x ON x.empresa_id = i.empresa_id AND x.id = i.transacao_bancaria_id
           WHERE i.empresa_id = t.empresa_id AND i.transferencia_financeira_id = t.id AND i.desfeito_em IS NULL AND x.conta_financeira_id = $2)
     ) m WHERE abs(m.data - $5::date) <= $6::int AND NOT (m.chave = ANY($7::text[])) ORDER BY abs(m.data - $5::date), m.chave LIMIT 1`,
    [tenantId, line.conta_financeira_id, line.tipo, line.valor, line.data, days, claimed])
  return found ? { chave: String(found.chave), descricao: String(found.descricao), data: found.data instanceof Date ? found.data.toISOString().slice(0, 10) : String(found.data).slice(0, 10) } : null
}

/** Dias entre o vencimento e o banco, para a conta em aberto do mesmo cadastro da regra: pode ter sido paga adiantada ou com atraso. */
const SAME_PARTY_DAYS = 31

/** Parcela em aberto com o mesmo saldo da linha: do cadastro da regra, ou de outro com vencimento perto da data. Previsão não conta. */
async function openInstallment(client: SQLClient, tenantId: number, side: 'pagar' | 'receber', line: { data: string; valor: string }, partyId: number, days: number, claimed: string[]) {
  const party = side === 'pagar' ? 'fornecedor_id' : 'cliente_id'
  const { rows: [found] } = await client.query(
    `SELECT 'c' || parcelas.id AS chave, c.descricao, e.nome AS participante, parcelas.data_vencimento::text AS vencimento
     FROM erp.contas_${side}_parcelas parcelas
     JOIN erp.contas_${side} c ON c.empresa_id = parcelas.empresa_id AND c.id = parcelas.conta_${side}_id
     JOIN erp.entidades e ON e.empresa_id = c.empresa_id AND e.id = c.${party}
     ${financialCompositionSql(side)}
     WHERE parcelas.empresa_id = $1 AND parcelas.excluido_em IS NULL AND c.excluido_em IS NULL AND c.tipo_lancamento = 'efetivo'
       AND parcelas.status IN ('aberto', 'parcial', 'vencido') AND composicao.saldo = $2::numeric
       AND abs(parcelas.data_vencimento - $3::date) <= CASE WHEN c.${party} = $4 THEN greatest($5::int, ${SAME_PARTY_DAYS}) ELSE $5::int END
       AND NOT ('c' || parcelas.id = ANY($6::text[]))
     ORDER BY (c.${party} = $4) DESC, abs(parcelas.data_vencimento - $3::date), parcelas.id LIMIT 1`,
    [tenantId, line.valor, line.data, partyId, days, claimed])
  return found ? { chave: String(found.chave), descricao: String(found.descricao || 'sem descrição'), participante: String(found.participante), vencimento: String(found.vencimento) } : null
}

// Movimentos de dinheiro de uma conta ($1 empresa, $2 conta): pagamentos e estornos, transferências e adiantamentos.
// Mesma conta usada na conferência do extrato e no saldo da conta.
const MOVIMENTOS_DA_CONTA_SQL = `
       SELECT p.data_pagamento AS data, p.valor_liquido * CASE WHEN p.estorno_de_pagamento_id IS NULL THEN 1 ELSE -1 END * CASE WHEN p.tipo = 'receber' THEN 1 ELSE -1 END AS valor
       FROM erp.pagamentos p WHERE p.empresa_id = $1 AND p.conta_financeira_id = $2 AND p.excluido_em IS NULL
       UNION ALL
       SELECT t.data_transferencia, CASE WHEN t.conta_destino_id = $2 THEN t.valor ELSE -t.valor END FROM erp.transferencias_financeiras t
       WHERE t.empresa_id = $1 AND t.status = 'concluida' AND t.excluido_em IS NULL AND (t.conta_origem_id = $2 OR t.conta_destino_id = $2)
       UNION ALL
       SELECT a.data_movimento, a.valor * CASE WHEN a.tipo = 'reversao' THEN CASE WHEN (o.lado = 'receber') = (o.tipo = 'constituicao') THEN -1 ELSE 1 END
         WHEN (a.lado = 'receber') = (a.tipo = 'constituicao') THEN 1 ELSE -1 END
       FROM erp.adiantamentos a LEFT JOIN erp.adiantamentos o ON o.empresa_id = a.empresa_id AND o.id = a.reversao_de_id
       WHERE a.empresa_id = $1 AND a.conta_financeira_id = $2`

/** Saldo do ERP numa conta hoje: saldo inicial + movimentos desde a data do saldo inicial. */
export async function accountBalance(tenantId: number, accountId: number): Promise<number | null> {
  const [row] = await runQuery<{ saldo: string | null }>(
    `WITH conta AS (SELECT saldo_inicial, data_saldo_inicial FROM erp.contas_financeiras WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL),
     movimentos AS (${MOVIMENTOS_DA_CONTA_SQL})
     SELECT conta.saldo_inicial + coalesce((SELECT sum(valor) FROM movimentos m
       WHERE conta.data_saldo_inicial IS NULL OR m.data >= conta.data_saldo_inicial), 0) AS saldo FROM conta`, [tenantId, accountId])
  return row?.saldo == null ? null : Number(row.saldo)
}

// Extrato × ERP numa conta: último saldo informado pelo banco, saldo do ERP na mesma data, diferença,
// pendências e até que data tudo está conciliado.
export async function bankBalanceCheck(tenantId: number, accountId: number) {
  const [row] = await runQuery<Record<string, unknown>>(
    `WITH conta AS (SELECT id, nome, saldo_inicial, data_saldo_inicial FROM erp.contas_financeiras WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL),
     extrato AS (
       SELECT saldo, data FROM (
         SELECT i.saldo_extrato AS saldo, i.saldo_extrato_data AS data, i.criado_em, 0 AS ordem, i.id FROM erp.importacoes_bancarias i
         WHERE i.empresa_id = $1 AND i.conta_financeira_id = $2 AND i.saldo_extrato IS NOT NULL
         UNION ALL
         SELECT t.saldo_apos, t.data_transacao, t.criado_em, 1, t.id FROM erp.transacoes_bancarias t
         WHERE t.empresa_id = $1 AND t.conta_financeira_id = $2 AND t.saldo_apos IS NOT NULL AND t.excluido_em IS NULL
       ) s ORDER BY data DESC, criado_em DESC, ordem, id DESC LIMIT 1),
     movimentos AS (${MOVIMENTOS_DA_CONTA_SQL}),
     pendentes AS (
       SELECT t.data_transacao FROM erp.transacoes_bancarias t
       WHERE t.empresa_id = $1 AND t.conta_financeira_id = $2 AND t.status = 'pendente' AND t.excluido_em IS NULL)
     SELECT conta.nome, extrato.saldo AS saldo_extrato, extrato.data::text AS data_extrato,
       CASE WHEN extrato.data IS NULL THEN NULL ELSE conta.saldo_inicial + coalesce((SELECT sum(valor) FROM movimentos m
         WHERE m.data >= conta.data_saldo_inicial AND m.data <= extrato.data), 0) END AS saldo_erp,
       (SELECT count(*)::int FROM pendentes) AS pendentes,
       (SELECT min(data_transacao) - 1 FROM pendentes)::text AS conciliado_ate,
       (SELECT max(data_transacao)::text FROM erp.transacoes_bancarias t WHERE t.empresa_id = $1 AND t.conta_financeira_id = $2 AND t.excluido_em IS NULL) AS ultima_transacao
     FROM conta LEFT JOIN extrato ON true`, [tenantId, accountId])
  if (!row) throw new ErpDomainError('NOT_FOUND', 'Conta financeira não encontrada.', 404)
  const statement = row.saldo_extrato == null ? null : Number(row.saldo_extrato), erp = row.saldo_erp == null ? null : Number(row.saldo_erp)
  return {
    conta: row.nome, data_extrato: row.data_extrato, saldo_extrato: statement, saldo_erp: erp,
    diferenca: statement == null || erp == null ? null : Math.round((statement - erp) * 100) / 100,
    pendentes: Number(row.pendentes || 0),
    // Sem pendências, está conciliado até a última transação importada.
    conciliado_ate: Number(row.pendentes || 0) ? row.conciliado_ate : row.ultima_transacao,
  }
}
