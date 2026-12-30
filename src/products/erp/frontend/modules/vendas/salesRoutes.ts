// Endereço de cada lista de vendas: uma só para produtos e serviços.
export type SaleItemType = 'produto' | 'servico'
export type SaleRouteKind = 'venda' | 'orcamento' | 'contrato' | 'parcelas'

const ROUTES: Record<SaleRouteKind, string> = { venda: '/erp/vendas/pedidos', orcamento: '/erp/vendas/orcamentos', contrato: '/erp/vendas/contratos', parcelas: '/erp/vendas/parcelas' }

export const saleRoute = (kind: SaleRouteKind) => ROUTES[kind]
/** Resumo da venda aberto pelo endereço (notas, pedidos das lojas e outras telas). */
export const saleSummaryRoute = (id: string | number) => `${ROUTES.venda}?venda=${id}`
