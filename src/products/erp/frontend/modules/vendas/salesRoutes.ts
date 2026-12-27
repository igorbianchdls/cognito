// Endereço de cada lista do menu Vendas, já filtrada pelo tipo.
export type SaleItemType = 'produto' | 'servico'
export type SaleRouteKind = 'venda' | 'orcamento' | 'contrato'

const ROUTES: Record<SaleRouteKind, string> = {
  venda: '/erp/vendas/todas-vendas', orcamento: '/erp/vendas/todos-orcamentos', contrato: '/erp/vendas/todos-contratos',
}

/** `params`: o que mais vai no endereço (ex.: novo=1). */
export const saleRoute = (itemType: SaleItemType, kind: SaleRouteKind, params = '') => `${ROUTES[kind]}?item=${itemType}${params ? `&${params}` : ''}`
