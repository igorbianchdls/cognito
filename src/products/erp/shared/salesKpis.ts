/** Cartões da lista de vendas e orçamentos: a mesma lista no servidor (filtro e totais) e na tela. */
export const SALE_KPIS = ['em_aberto', 'confirmados', 'cancelados', 'todos'] as const
export type SaleKpi = (typeof SALE_KPIS)[number]
export type SaleKpiValues = Record<SaleKpi, { valor: number; quantidade: number }>
/** Tipo de negociação: todos, só vendas (e pedidos) ou só orçamentos. */
export type SaleDocumentFilter = '' | 'venda' | 'orcamento'

export function saleKpi(value: unknown): SaleKpi | null {
  return typeof value === 'string' && (SALE_KPIS as readonly string[]).includes(value) ? value as SaleKpi : null
}

export function saleKpiLabel(kpi: SaleKpi, documentType: SaleDocumentFilter) {
  const done = documentType === 'orcamento' ? 'Aprovados' : documentType === 'venda' ? 'Confirmadas' : 'Aprovados e confirmados'
  return { em_aberto: 'Em aberto', confirmados: done, cancelados: documentType === 'orcamento' ? 'Recusados e cancelados' : 'Cancelados', todos: 'Total do período' }[kpi]
}

const TONE: Partial<Record<SaleKpi, 'danger' | 'warning' | 'success'>> = { em_aberto: 'warning', confirmados: 'success', cancelados: 'danger' }

export function saleKpiCards(values: SaleKpiValues | null, documentType: SaleDocumentFilter) {
  return SALE_KPIS.map(id => ({
    id, label: saleKpiLabel(id, documentType), tone: TONE[id],
    amount: values?.[id].valor ?? 0, count: values?.[id].quantidade ?? 0,
  }))
}
