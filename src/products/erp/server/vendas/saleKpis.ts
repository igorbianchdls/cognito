import { SALE_KPIS, saleKpi, type SaleKpi } from '@/products/erp/shared/salesKpis'
import { kpiAggregates, kpiClause, type KpiDefinition } from '../financeiro/financeKpis'

/**
 * Etapa de uma venda ou orçamento, uma só por documento:
 * - cancelado: venda cancelada, ou orçamento recusado ou cancelado;
 * - confirmado: venda confirmada, ou orçamento aprovado ou já convertido em venda;
 * - em_aberto: o resto (venda em rascunho, orçamento em andamento ou enviado).
 */
export const SALE_STAGE_SQL = `CASE
           WHEN vendas.status = 'cancelada' OR (vendas.tipo_documento = 'orcamento' AND vendas.situacao IN ('cancelado', 'recusado')) THEN 'cancelado'
           WHEN (vendas.tipo_documento <> 'orcamento' AND vendas.status = 'confirmada') OR (vendas.tipo_documento = 'orcamento' AND vendas.situacao IN ('aprovado', 'convertido')) THEN 'confirmado'
           ELSE 'em_aberto'
         END`

const SALES: KpiDefinition<SaleKpi> = {
  condicao: { em_aberto: `etapa = 'em_aberto'`, confirmados: `etapa = 'confirmado'`, cancelados: `etapa = 'cancelado'`, todos: 'true' },
  valor: { em_aberto: 'total', confirmados: 'total', cancelados: 'total', todos: `CASE WHEN etapa = 'cancelado' THEN 0 ELSE total END` },
}

export const saleKpiClause = (filters?: Record<string, string>) => kpiClause(SALES, saleKpi(filters?.kpi), 'todos')
export const saleKpiAggregates = () => kpiAggregates(SALES, SALE_KPIS)
