import { runErpSystemEffects, type SQLClient } from '@/lib/postgres'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

// Ligações extrato × movimento do ERP: o que pode ser ligado a uma linha do extrato e o que acontece quando o movimento é desfeito.

/** Diferença aceita entre o repasse previsto do cartão e o crédito do banco (taxa cobrada diferente da contratada): 5%. */
export const CARD_TRANSFER_TOLERANCE = 0.05

export type MovementColumn = 'pagamento_id' | 'adiantamento_id' | 'transferencia_financeira_id'
export type BankMovement = { column: MovementColumn; id: number; account: number; direction: 'credito' | 'debito'; value: number; used: number }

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
  let base: Omit<BankMovement, 'used'> | null = null
  if (column === 'pagamento_id') {
    const row = (await client.query(
      `SELECT tipo, conta_financeira_id, valor_liquido FROM erp.pagamentos WHERE empresa_id = $1 AND id = $2 AND NOT conciliado AND excluido_em IS NULL
         AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL FOR UPDATE`, [tenantId, id])).rows[0]
    if (row) base = { column, id, account: Number(row.conta_financeira_id), direction: row.tipo === 'receber' ? 'credito' : 'debito', value: Number(row.valor_liquido) }
  } else if (column === 'adiantamento_id') {
    const row = (await client.query(
      `SELECT a.lado, a.tipo, a.conta_financeira_id, a.valor FROM erp.adiantamentos a WHERE a.empresa_id = $1 AND a.id = $2 AND a.tipo <> 'reversao'
         AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)`, [tenantId, id])).rows[0]
    if (row) base = { column, id, account: Number(row.conta_financeira_id), direction: (row.lado === 'receber') === (row.tipo === 'constituicao') ? 'credito' : 'debito', value: Number(row.valor) }
  } else {
    const row = (await client.query(
      `SELECT conta_origem_id, conta_destino_id, valor FROM erp.transferencias_financeiras WHERE empresa_id = $1 AND id = $2 AND status = 'concluida'
         AND pagamento_origem_id IS NULL AND excluido_em IS NULL FOR UPDATE`, [tenantId, id])).rows[0]
    if (row) {
      const origin = Number(row.conta_origem_id) === accountId
      base = { column, id, account: origin ? accountId : Number(row.conta_destino_id), direction: origin ? 'debito' : 'credito', value: Number(row.valor) }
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
