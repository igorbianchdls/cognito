// Produtos e Serviços saíram do menu (dezembro de 2026): as vendas ficam só em Vendas, com o filtro Todos | Produtos |
// Serviços (?item=). Os endereços antigos abrem a lista nova já filtrada; o resto do endereço (?novo=, ?nota_id=…) vai
// junto. Usado pelo next.config.ts e pelo servidor dos testes de tela.
export const OLD_SALES_ROUTES: Record<string, string> = {
  '/erp/vendas/pedidos': '/erp/vendas/todas-vendas?item=produto',
  '/erp/vendas/vendas-servicos': '/erp/vendas/todas-vendas?item=servico',
  '/erp/vendas/orcamentos': '/erp/vendas/todos-orcamentos?item=produto',
  '/erp/vendas/orcamentos-servicos': '/erp/vendas/todos-orcamentos?item=servico',
  '/erp/vendas/contratos-produtos': '/erp/vendas/todos-contratos?item=produto',
  '/erp/vendas/contratos': '/erp/vendas/todos-contratos?item=servico',
  '/erp/vendas/ordens-servico': '/erp/vendas/todas-ordens',
  '/erp/vendas/parcelas-produtos': '/erp/vendas/todas-parcelas?item=produto',
  '/erp/vendas/parcelas-servicos': '/erp/vendas/todas-parcelas?item=servico',
  '/erp/vendas/notas-produto': '/erp/vendas/todas-notas?item=produto',
  '/erp/vendas/notas-fiscais': '/erp/vendas/todas-notas?item=servico',
  '/erp/vendas/devolucoes': '/erp/vendas/todas-vendas?devolucao=com',
  '/erp/vendas/entregas': '/erp/vendas/todas-vendas',
}
