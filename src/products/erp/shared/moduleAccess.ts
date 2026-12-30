import type { ErpModuleId } from '@/products/erp/shared/types'
import type { ErpCapability } from '@/products/erp/shared/professionalContracts'
import { DASHBOARDS, type DashboardId } from '@/products/erp/shared/dashboardContracts'

export type ErpConnectedModuleId = Extract<
  ErpModuleId,
  | 'clientes'
  | 'fornecedores'
  | 'vendedores'
  | 'transportadoras'
  | 'produtos'
  | 'servicos'
  | 'categorias'
  | 'categorias-cadastro'
  | 'contas-contabeis'
  | 'pedidos'
  | 'pedidos-compra'
  | 'contas-a-receber'
  | 'contas-a-pagar'
  | 'contas-financeiras'
>

export function isErpConnectedModuleId(value: string): value is ErpConnectedModuleId {
  return (
    value === 'clientes'
    || value === 'fornecedores'
    || value === 'vendedores'
    || value === 'transportadoras'
    || value === 'produtos'
    || value === 'servicos'
    || value === 'categorias'
    || value === 'categorias-cadastro'
    || value === 'contas-contabeis'
    || value === 'pedidos'
    || value === 'pedidos-compra'
    || value === 'contas-a-receber'
    || value === 'contas-a-pagar'
    || value === 'contas-financeiras'
  )
}

const ERP_MODULE_CAPABILITIES: Record<
  ErpConnectedModuleId,
  { read: ErpCapability; manage: ErpCapability }
> = {
  clientes: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  fornecedores: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  vendedores: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  transportadoras: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  produtos: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  servicos: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  'contas-contabeis': { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  categorias: { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  'categorias-cadastro': { read: 'erp.cadastros.visualizar', manage: 'erp.cadastros.gerenciar' },
  pedidos: { read: 'erp.vendas.visualizar', manage: 'erp.vendas.gerenciar' },
  'pedidos-compra': { read: 'erp.compras.visualizar', manage: 'erp.compras.gerenciar' },
  'contas-a-receber': { read: 'erp.financeiro.visualizar', manage: 'erp.financeiro.gerenciar' },
  'contas-a-pagar': { read: 'erp.financeiro.visualizar', manage: 'erp.financeiro.gerenciar' },
  'contas-financeiras': { read: 'erp.financeiro.visualizar', manage: 'erp.configuracoes.gerenciar' },
}

export function getErpModuleCapability(entityId: ErpConnectedModuleId, access: 'read' | 'manage') {
  return ERP_MODULE_CAPABILITIES[entityId][access]
}

const SECTION_CAPABILITY: Partial<Record<string, ErpCapability>> = {
  vendas: 'erp.vendas.visualizar', ecommerce: 'erp.vendas.visualizar', pdv: 'erp.pdv.supervisionar', financeiro: 'erp.financeiro.visualizar', compras: 'erp.compras.visualizar', estoque: 'erp.estoque.visualizar',
  cadastros: 'erp.cadastros.visualizar', relatorios: 'erp.relatorios.visualizar', dashboards: 'erp.relatorios.visualizar',
}
// Páginas que ficam numa área mas mostram dados de outra: além da área, pedem esta capacidade.
const PAGE_CAPABILITY: Partial<Record<string, ErpCapability>> = {
  'vendas/parcelas': 'erp.financeiro.visualizar', 'vendas/parcelas-produtos': 'erp.financeiro.visualizar', 'vendas/parcelas-servicos': 'erp.financeiro.visualizar',
  'compras/parcelas-a-pagar': 'erp.financeiro.visualizar', 'vendas/tabelas-preco': 'erp.cadastros.visualizar',
  'cadastros/automacoes': 'erp.configuracoes.gerenciar',
}

/** O que o perfil precisa ter para abrir uma página do ERP: a mesma regra para a página, as abas e os atalhos. */
export function getErpPageCapabilities(section: string, module?: string): ErpCapability[] {
  // Cada painel pede também o acesso à área dele (o de vendas pede vendas), como a API.
  const painel = section === 'dashboards' ? DASHBOARDS[module as DashboardId]?.capabilities ?? [] : []
  return [...new Set([SECTION_CAPABILITY[section], PAGE_CAPABILITY[`${section}/${module}`], ...painel])].filter((item): item is ErpCapability => Boolean(item))
}
