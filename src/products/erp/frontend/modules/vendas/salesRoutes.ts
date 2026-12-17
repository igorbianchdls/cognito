// Endereço de cada lista de vendas: no menu Produtos ficam as vendas de produtos e no menu Serviços as de serviços.
export type SaleItemType = 'produto' | 'servico'
export type SaleRouteKind = 'venda' | 'orcamento' | 'contrato' | 'parcelas'

const ROUTES: Record<SaleItemType, Record<SaleRouteKind, string>> = {
  produto: { venda: '/erp/vendas/pedidos', orcamento: '/erp/vendas/orcamentos', contrato: '/erp/vendas/contratos-produtos', parcelas: '/erp/vendas/parcelas-produtos' },
  servico: { venda: '/erp/vendas/vendas-servicos', orcamento: '/erp/vendas/orcamentos-servicos', contrato: '/erp/vendas/contratos', parcelas: '/erp/vendas/parcelas-servicos' },
}

export function saleRoute(itemType: SaleItemType, kind: SaleRouteKind) {
  return ROUTES[itemType][kind]
}
