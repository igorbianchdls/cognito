// Contadores do menu: o que pede atenção hoje (contas vencendo ou vencidas, lançamentos do banco a conciliar e notas que
// falharam) e o que a empresa vende, para esconder as abas que ela não usa. Cada número só é calculado para quem tem
// permissão de ver a área.
import { runQuery } from '@/lib/postgres'
import { businessDay } from '@/products/erp/shared/businessDate'
import type { CompanySales } from '@/products/erp/shared/navigation'
import { noteScope } from '../fiscal/acesso'

export async function readMenuCounters(tenantId: number, can: { financeiro: boolean; vendas?: boolean }) {
  const [financeiro, vendas] = await Promise.all([can.financeiro ? financialCounters(tenantId) : {}, can.vendas ? salesCounters(tenantId) : {}])
  return { ...financeiro, ...vendas }
}

async function financialCounters(tenantId: number) {
  const today = businessDay()
  const [row] = await runQuery<{ receber: number; pagar: number; conciliar: number }>(
    `SELECT
       (SELECT count(*)::int FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
         WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND c.tipo_lancamento IS DISTINCT FROM 'previsao' AND p.status IN ('aberto', 'parcial', 'vencido') AND p.data_vencimento <= $2::date) AS receber,
       (SELECT count(*)::int FROM erp.contas_pagar_parcelas p JOIN erp.contas_pagar c ON c.empresa_id = p.empresa_id AND c.id = p.conta_pagar_id
         WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND c.tipo_lancamento IS DISTINCT FROM 'previsao' AND p.status IN ('aberto', 'parcial', 'vencido') AND p.data_vencimento <= $2::date) AS pagar,
       (SELECT count(*)::int FROM erp.transacoes_bancarias t WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL) AS conciliar`,
    [tenantId, today],
  )
  return { receber: row?.receber ?? 0, pagar: row?.pagar ?? 0, conciliar: row?.conciliar ?? 0 }
}

/** Notas de saída que falharam e ainda não têm outra autorizada no lugar (mesma venda e mesmo tipo de item). */
async function salesCounters(tenantId: number): Promise<{ notas: number; vende: CompanySales }> {
  const [row] = await runQuery<{ notas: number } & CompanySales>(
    `SELECT
       (SELECT count(*)::int FROM erp.notas_fiscais n WHERE n.empresa_id = $1 AND n.excluido_em IS NULL AND n.direcao = 'saida' AND n.status IN ('falha', 'rejeitada')${await noteScope(null, 'n')}
         AND NOT EXISTS (SELECT 1 FROM erp.notas_fiscais o WHERE o.empresa_id = n.empresa_id AND o.venda_id = n.venda_id AND o.id <> n.id AND o.excluido_em IS NULL
           AND o.status = 'emitida' AND o.finalidade = n.finalidade AND (o.tipo = 'nfse') = (n.tipo = 'nfse'))) AS notas,
       (EXISTS (SELECT 1 FROM erp.produtos p WHERE p.empresa_id = $1 AND p.ativo AND p.excluido_em IS NULL)
         OR EXISTS (SELECT 1 FROM erp.notas_fiscais n WHERE n.empresa_id = $1 AND n.excluido_em IS NULL AND n.direcao = 'saida' AND n.tipo IN ('nfe', 'nfce'))) AS produtos,
       (EXISTS (SELECT 1 FROM erp.servicos s WHERE s.empresa_id = $1 AND s.ativo AND s.excluido_em IS NULL)
         OR EXISTS (SELECT 1 FROM erp.notas_fiscais n WHERE n.empresa_id = $1 AND n.excluido_em IS NULL AND n.direcao = 'saida' AND n.tipo = 'nfse')) AS servicos`,
    [tenantId],
  )
  return { notas: row?.notas ?? 0, vende: { produtos: row?.produtos ?? true, servicos: row?.servicos ?? true } }
}
