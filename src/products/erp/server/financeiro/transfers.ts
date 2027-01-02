import { withTransaction } from '@/lib/postgres'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

/**
 * CB-14: cancela uma transferência lançada errado. O dinheiro volta para a conta de origem no ERP e o registro fica no
 * histórico como cancelado. Repetir o pedido devolve o mesmo resultado.
 */
export async function cancelTransfer(input: { tenantId: number; actorId: number; id: number; reason: string }) {
  return withTransaction(async client => {
    const row = (await client.query(
      `SELECT id::text, status, data_transferencia::text AS data, pagamento_origem_id FROM erp.transferencias_financeiras
       WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`, [input.tenantId, input.id])).rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Transferência não encontrada.', 404)
    if (row.pagamento_origem_id != null) throw new ErpDomainError('INVALID_STATE', 'Este é um repasse do cartão. Para desfazer, estorne o recebimento que o gerou.', 409)
    if (row.status === 'cancelada') return { id: String(row.id), status: 'cancelada' }
    const linked = (await client.query(
      'SELECT 1 FROM erp.conciliacoes_bancarias_itens WHERE empresa_id = $1 AND transferencia_financeira_id = $2 AND desfeito_em IS NULL LIMIT 1', [input.tenantId, input.id])).rows[0]
    if (linked) throw new ErpDomainError('INVALID_STATE', 'Esta transferência está conciliada com o extrato. Desfaça a conciliação antes de cancelar.', 409)
    await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: String(row.data) })
    await client.query(
      `UPDATE erp.transferencias_financeiras SET status = 'cancelada', atualizado_por = $3,
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('cancelada_em', now(), 'cancelada_por', $3::bigint, 'motivo_cancelamento', $4::text) WHERE empresa_id = $1 AND id = $2`,
      [input.tenantId, input.id, input.actorId, input.reason])
    return { id: String(row.id), status: 'cancelada' }
  })
}
