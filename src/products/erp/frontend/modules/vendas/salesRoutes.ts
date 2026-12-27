// Endereço de cada lista de vendas: no menu Produtos ficam as vendas de produtos e no menu Serviços as de serviços.
export type SaleItemType = 'produto' | 'servico'
export type SaleRouteKind = 'venda' | 'orcamento' | 'contrato' | 'parcelas'

const ROUTES: Record<SaleItemType, Record<SaleRouteKind, string>> = {
  produto: { venda: '/erp/vendas/pedidos', orcamento: '/erp/vendas/orcamentos', contrato: '/erp/vendas/contratos-produtos', parcelas: '/erp/vendas/parcelas-produtos' },
  servico: { venda: '/erp/vendas/vendas-servicos', orcamento: '/erp/vendas/orcamentos-servicos', contrato: '/erp/vendas/contratos', parcelas: '/erp/vendas/parcelas-servicos' },
}

const ALL_SALES: Record<SaleRouteKind, string> = {
  venda: '/erp/vendas/todas-vendas', orcamento: '/erp/vendas/todos-orcamentos', contrato: '/erp/vendas/todos-contratos', parcelas: '/erp/vendas/todas-parcelas',
}

/** `params`: o que vai no endereço (ex.: novo=1). `allSales`: continua no menu Vendas, filtrado pelo tipo. */
export function saleRoute(itemType: SaleItemType, kind: SaleRouteKind, params = '', allSales = false) {
  const query = [allSales ? `item=${itemType}` : '', params].filter(Boolean).join('&')
  return (allSales ? ALL_SALES : ROUTES[itemType])[kind] + (query ? `?${query}` : '')
}
