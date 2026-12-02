// Contadores do menu: o que pede atenção hoje (contas vencendo ou vencidas e lançamentos do banco a conciliar).
// Cada número só é calculado para quem tem permissão de ver a área.
import { runQuery } from '@/lib/postgres'
import { businessDay } from '@/products/erp/shared/businessDate'

export async function readMenuCounters(tenantId: number, can: { financeiro: boolean }) {
  if (!can.financeiro) return {}
  const today = businessDay()
  const [row] = await runQuery<{ receber: number; pagar: number; conciliar: number }>(
    `SELECT
       (SELECT count(*)::int FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
         WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status IN ('aberto', 'parcial', 'vencido') AND p.data_vencimento <= $2::date) AS receber,
       (SELECT count(*)::int FROM erp.contas_pagar_parcelas p JOIN erp.contas_pagar c ON c.empresa_id = p.empresa_id AND c.id = p.conta_pagar_id
         WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status IN ('aberto', 'parcial', 'vencido') AND p.data_vencimento <= $2::date) AS pagar,
       (SELECT count(*)::int FROM erp.transacoes_bancarias t WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL) AS conciliar`,
    [tenantId, today],
  )
  return { receber: row?.receber ?? 0, pagar: row?.pagar ?? 0, conciliar: row?.conciliar ?? 0 }
}
