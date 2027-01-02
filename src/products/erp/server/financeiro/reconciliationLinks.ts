import { runErpSystemEffects, type SQLClient } from '@/lib/postgres'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// Ligações extrato × movimento do ERP: o que pode ser ligado a uma linha do extrato e o que acontece quando o movimento é desfeito.

/** Diferença aceita entre o repasse previsto do cartão e o crédito do banco (taxa cobrada diferente da contratada): 5%. */
export const CARD_TRANSFER_TOLERANCE = 0.05

export type MovementColumn = 'pagamento_id' | 'adiantamento_id' | 'transferencia_financeira_id'
export type BankMovement = { column: MovementColumn; id: number; account: number; direction: 'credito' | 'debito'; value: number; used: number; date: string }

/**
 * O movimento escolhido para uma linha do extrato. A tela manda um campo só (`pagamento_id`), com prefixo quando não é
 * recebimento nem pagamento: `adiantamento:12`, `transferencia:34`.
 */
export function movementReference(values: Record<string, unknown>): { column: MovementColumn; id: number } {
  const raw = String(values.pagamento_id ?? '')
  const prefixed = /^(adiantamento|transferencia):(\d+)$/.exec(raw)
  const column: MovementColumn = prefixed ? (prefixed[1] === 'adiantamento' ? 'adiantamento_id' : 'transferencia_financeira_id')
    : values.transferencia_financeira_id ? 'transferencia_financeira_id' : values.adiantamento_id ? 'adiantamento_id' : 'pagamento_id'
  const id = Number(prefixed ? prefixed[2] : values[column])
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'Escolha o recebimento, pagamento, adiantamento ou transferência.')
  return { column, id }
}

/** Lê e trava o movimento, na visão da conta do extrato. Nulo quando não está disponível (estornado, revertido, cancelado). */
export async function loadBankMovement(client: Pick<SQLClient, 'query'>, tenantId: number, reference: { column: MovementColumn; id: number }, accountId: number): Promise<BankMovement | null> {
  const { column, id } = reference
  const day = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
  let base: Omit<BankMovement, 'used'> | null = null
  if (column === 'pagamento_id') {
    const row = (await client.query(
      `SELECT tipo, conta_financeira_id, valor_liquido, data_pagamento::text AS dia FROM erp.pagamentos WHERE empresa_id = $1 AND id = $2 AND NOT conciliado AND excluido_em IS NULL
         AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL FOR UPDATE`, [tenantId, id])).rows[0]
    if (row) base = { column, id, account: Number(row.conta_financeira_id), direction: row.tipo === 'receber' ? 'credito' : 'debito', value: Number(row.valor_liquido), date: day(row.dia) }
  } else if (column === 'adiantamento_id') {
    const row = (await client.query(
      `SELECT a.lado, a.tipo, a.conta_financeira_id, a.valor, a.data_movimento::text AS dia FROM erp.adiantamentos a WHERE a.empresa_id = $1 AND a.id = $2 AND a.tipo <> 'reversao'
         AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)`, [tenantId, id])).rows[0]
    if (row) base = { column, id, account: Number(row.conta_financeira_id), direction: (row.lado === 'receber') === (row.tipo === 'constituicao') ? 'credito' : 'debito', value: Number(row.valor), date: day(row.dia) }
  } else {
    const row = (await client.query(
      `SELECT conta_origem_id, conta_destino_id, valor, data_transferencia::text AS dia FROM erp.transferencias_financeiras WHERE empresa_id = $1 AND id = $2 AND status = 'concluida'
         AND pagamento_origem_id IS NULL AND excluido_em IS NULL FOR UPDATE`, [tenantId, id])).rows[0]
    if (row) {
      const origin = Number(row.conta_origem_id) === accountId
      base = { column, id, account: origin ? accountId : Number(row.conta_destino_id), direction: origin ? 'debito' : 'credito', value: Number(row.valor), date: day(row.dia) }
    }
  }
  if (!base) return null
  // A transferência aparece nos dois extratos (saída numa conta, entrada na outra): conta só o que já foi ligado nesta conta.
  const used = await client.query(
    `SELECT coalesce(sum(i.valor_conciliado), 0) AS valor FROM erp.conciliacoes_bancarias_itens i
     JOIN erp.transacoes_bancarias t ON t.empresa_id = i.empresa_id AND t.id = i.transacao_bancaria_id
     WHERE i.empresa_id = $1 AND i.${column} = $2 AND i.desfeito_em IS NULL AND t.conta_financeira_id = $3`, [tenantId, id, accountId])
  return { ...base, used: Number(used.rows[0]?.valor || 0) }
}

/** Grava as ligações de uma linha do extrato numa conciliação só. */
export async function createLinks(client: Pick<SQLClient, 'query'>, input: {
  tenantId: number; actorId: number; transactionId: number; accountId: number; date: string; origin: 'sugerida' | 'manual'; items: Array<{ column: MovementColumn; id: number; value: number }>
}) {
  const reconciliation = await client.query(
    `INSERT INTO erp.conciliacoes_bancarias (empresa_id, conta_financeira_id, periodo_inicio, periodo_fim, status, conciliado_em, criado_por, atualizado_por)
     VALUES ($1, $2, $3, $3, 'concluida', now(), $4, $4) RETURNING id`, [input.tenantId, input.accountId, input.date, input.actorId])
  for (const item of input.items) await client.query(
    `INSERT INTO erp.conciliacoes_bancarias_itens (empresa_id, conciliacao_id, transacao_bancaria_id, ${item.column}, valor_conciliado, origem_conciliacao, criado_por)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`, [input.tenantId, reconciliation.rows[0].id, input.transactionId, item.id, item.value, input.origin, input.actorId])
  return String(reconciliation.rows[0].id)
}

/** O crédito do banco confirma o repasse previsto: data e valor do extrato. A diferença fica no saldo da maquininha para conferência. */
export async function concludeCardTransfer(client: Pick<SQLClient, 'query'>, input: { tenantId: number; actorId: number; id: number; date: string; credited: number; expected: number }) {
  await client.query(
    `UPDATE erp.transferencias_financeiras SET status = 'concluida', data_transferencia = $3, valor = $4, atualizado_por = $5,
       metadata = metadata || jsonb_build_object('valor_previsto', $6::numeric, 'diferenca', $4::numeric - $6::numeric, 'data_prevista', data_transferencia)
     WHERE empresa_id = $1 AND id = $2`, [input.tenantId, input.id, input.date, input.credited, input.actorId, input.expected])
}

const dayText = (date: string) => date.split('-').reverse().join('/')
/** CB-49 (aviso, não bloqueia): o lançamento está longe da data do extrato. Pode ser a parcela de outro mês. */
export function distantDateWarning(lineDate: string, dates: string[]) {
  const distance = (date: string) => Math.round(Math.abs(Date.parse(`${lineDate}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000)
  const far = [...dates].sort((a, b) => distance(b) - distance(a))[0]
  return far && distance(far) > 30 ? `Atenção: a linha do extrato é de ${dayText(lineDate)} e o lançamento é de ${dayText(far)}, ${distance(far)} dias de diferença. Se não for o mesmo dinheiro, desfaça a conciliação.` : null
}

/** Desfaz as ligações indicadas e cancela a conciliação que ficar sem nenhuma. O status do extrato é recalculado pelo banco. */
export async function undoLinks(client: Pick<SQLClient, 'query'>, input: { tenantId: number; actorId: number; items: Array<{ id: unknown; conciliacao_id: unknown }> }) {
  if (!input.items.length) return
  await client.query(
    `UPDATE erp.conciliacoes_bancarias_itens SET desfeito_em = now(), desfeito_por = $3 WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND desfeito_em IS NULL`,
    [input.tenantId, input.items.map(item => Number(item.id)), input.actorId])
  await client.query(
    `UPDATE erp.conciliacoes_bancarias SET status = 'cancelada', atualizado_por = $3
     WHERE empresa_id = $1 AND id = ANY($2::bigint[])
       AND NOT EXISTS (SELECT 1 FROM erp.conciliacoes_bancarias_itens ativo
         WHERE ativo.empresa_id = $1 AND ativo.conciliacao_id = conciliacoes_bancarias.id AND ativo.desfeito_em IS NULL)`,
    [input.tenantId, [...new Set(input.items.map(item => Number(item.conciliacao_id)))], input.actorId])
}

/**
 * CR-22: o movimento que é estornado ou revertido solta a linha do extrato ligada a ele; ela volta a pendente, para ser
 * conciliada com o lançamento certo. Roda como efeito do estorno: quem estorna não precisa gerenciar a conciliação.
 */
export async function releaseReconciledMovement(client: SQLClient, input: { tenantId: number; actorId: number; column: MovementColumn; id: number }) {
  const linked = await client.query(
    `SELECT i.id, i.conciliacao_id, t.data_transacao::text AS data FROM erp.conciliacoes_bancarias_itens i
     JOIN erp.transacoes_bancarias t ON t.empresa_id = i.empresa_id AND t.id = i.transacao_bancaria_id
     WHERE i.empresa_id = $1 AND i.${input.column} = $2 AND i.desfeito_em IS NULL`, [input.tenantId, input.id])
  if (!linked.rows.length) return 0
  for (const date of new Set(linked.rows.map(row => String(row.data)))) await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date })
  await runErpSystemEffects(client, 'erp.financeiro.visualizar', () => undoLinks(client, { ...input, items: linked.rows as Array<{ id: unknown; conciliacao_id: unknown }> }))
  return linked.rows.length
}
