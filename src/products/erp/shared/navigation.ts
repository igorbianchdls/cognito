import {
  IconAddressBook,
  IconCashBanknote,
  IconClipboardList,
  IconHomeStats,
  IconPackages,
  IconReportAnalytics,
  IconBuildingStore,
  IconCashRegister,
  IconShoppingBag,
} from '@tabler/icons-react'

import type { ErpModuleId, ErpNavigationItem, ErpSectionId } from '@/products/erp/shared/types'
import { isRetiredErpReport } from './reportCatalog'
import { DASHBOARDS, DASHBOARD_IDS } from './dashboardContracts'

export const ERP_DEFAULT_SECTION: ErpSectionId = 'overview'
export const ERP_DEFAULT_MODULE: ErpModuleId = 'overview'

const navigation: ErpNavigationItem[] = [
  {
    id: 'overview', label: 'Meu Negócio', href: '/erp', icon: IconHomeStats,
    description: 'Resumo operacional do ERP.', modules: [],
  },
  {
    id: 'dashboards', label: 'Meu Negócio', href: '/erp', icon: IconReportAnalytics,
    description: 'Indicadores e análises da empresa.', modules: DASHBOARD_IDS.map(id=>({id,label:DASHBOARDS[id].title,href:'/erp/dashboards/'+id,description:DASHBOARDS[id].description})),
  },
  {
    id: 'cadastros', label: 'Cadastros', href: '/erp/cadastros/clientes', icon: IconAddressBook,
    description: 'Clientes, fornecedores, produtos e tabelas auxiliares.',
    modules: [
      { id: 'clientes', label: 'Clientes', href: '/erp/cadastros/clientes', description: 'Base comercial e fiscal de clientes.' },
      { id: 'fornecedores', label: 'Fornecedores', href: '/erp/cadastros/fornecedores', description: 'Parceiros de compra, serviços e operação.' },
      { id: 'vendedores', label: 'Vendedores', href: '/erp/cadastros/vendedores', description: 'Responsáveis comerciais das vendas.' },
      { id: 'transportadoras', label: 'Transportadoras', href: '/erp/cadastros/transportadoras', description: 'Transportadoras usadas no frete das vendas.' },
      { id: 'centros-custo', label: 'Centros de custo', href: '/erp/cadastros/centros-custo', description: 'Centros de custo usados nos lançamentos e relatórios.' },
      { id: 'unidades-medida', label: 'Unidades de medida', href: '/erp/cadastros/unidades-medida', description: 'Unidades padronizadas para os produtos (UN, KG, CX).' },
      { id: 'marcas', label: 'Marcas', href: '/erp/cadastros/marcas', description: 'Marcas dos produtos.' },
      { id: 'produtos', label: 'Produtos', href: '/erp/cadastros/produtos', description: 'SKUs, preços e categorias.' },
      { id: 'servicos', label: 'Serviços', href: '/erp/cadastros/servicos', description: 'Serviços vendidos, preços e classificação.' },
      { id: 'categorias', label: 'Categorias financeiras', href: '/erp/cadastros/categorias', description: 'Receitas e despesas e o grupo da DRE de cada uma.' },
      { id: 'contas-contabeis', label: 'Contas contábeis', href: '/erp/cadastros/contas-contabeis', description: 'Grupos, contas específicas e vínculos contábeis da empresa.' },
      { id: 'categorias-cadastro', label: 'Categorias de cadastro', href: '/erp/cadastros/categorias-cadastro', description: 'Agrupamentos de produtos, serviços, clientes e fornecedores.' },
      { id: 'importacoes', label: 'Importar e exportar', href: '/erp/cadastros/importacoes', description: 'Movimentação de cadastros por CSV.' },
    ],
  },
  {
    id: 'vendas', label: 'Vendas', href: '/erp/vendas/pedidos', icon: IconShoppingBag,
    description: 'Pedidos, contratos, atendimento e emissão fiscal.',
    modules: [
      { id: 'pedidos', label: 'Vendas', href: '/erp/vendas/pedidos', description: 'Vendas de produtos e serviços, com a nota de cada uma.' },
      { id: 'orcamentos', label: 'Orçamentos', href: '/erp/vendas/orcamentos', description: 'Propostas de produtos e serviços e conversão em venda.' },
      { id: 'orcamentos-servicos', label: 'Orçamentos de serviços', href: '/erp/vendas/orcamentos-servicos', description: 'Propostas de venda de serviços e conversão em venda.' },
      { id: 'vendas-servicos', label: 'Vendas de serviços', href: '/erp/vendas/vendas-servicos', description: 'Vendas de serviços e acompanhamento.' },
      { id: 'parcelas', label: 'Parcelas a receber', href: '/erp/vendas/parcelas', description: 'Parcelas das vendas de produtos e serviços.' },
      { id: 'parcelas-produtos', label: 'Parcelas a receber de produtos', href: '/erp/vendas/parcelas-produtos', description: 'Parcelas das vendas de produtos.' },
      { id: 'parcelas-servicos', label: 'Parcelas a receber de serviços', href: '/erp/vendas/parcelas-servicos', description: 'Parcelas das vendas de serviços.' },
      { id: 'contratos-produtos', label: 'Contratos de produtos', href: '/erp/vendas/contratos-produtos', description: 'Vendas recorrentes de produtos.' },
      { id: 'notas-produto', label: 'Notas fiscais de produto', href: '/erp/vendas/notas-produto', description: 'NF-e de saída: emissão, arquivos e e-mail.' },
      { id: 'notas-consumidor', label: 'Notas ao consumidor', href: '/erp/vendas/notas-consumidor', description: 'NFC-e do balcão e da frente de caixa: emissão, arquivos e e-mail.' },
      { id: 'ordens-servico', label: 'Ordens de serviço', href: '/erp/vendas/ordens-servico', description: 'Execução de serviços, equipamentos e histórico.' },
      { id: 'contratos', label: 'Contratos', href: '/erp/vendas/contratos', description: 'Vendas recorrentes de produtos e serviços.' },
      { id: 'documentos-fiscais', label: 'Todas as notas', href: '/erp/vendas/documentos-fiscais', description: 'NFS-e, NF-e, NFC-e e notas de compra num lugar: arquivos, e-mail, NF-e em lote e pacote do contador.' },
      {id:'notas-fiscais',label:'Notas fiscais de serviço',href:'/erp/vendas/notas-fiscais',description:'NFS-e: rascunho, revisão, emissão, cancelamento, histórico e PDF.'},
      { id: 'dados-fiscais', label: 'Fiscal e certificado', href: '/erp/vendas/dados-fiscais', description: 'Dados fiscais da empresa, certificado digital A1, provedor de emissão e numeração das notas.' },
      { id: 'regras-fiscais', label: 'Regras fiscais', href: '/erp/vendas/regras-fiscais', description: 'Cenários da NF-e: CFOP, ICMS, ST, DIFAL, IPI, PIS/COFINS e IBS/CBS por operação e destino.' },
      { id: 'tabelas-preco', label: 'Tabelas de preço', href: '/erp/vendas/tabelas-preco', description: 'Preços por cliente, faixa de quantidade, mínimo e desconto máximo.' },
      { id: 'metas-vendas', label: 'Metas', href: '/erp/vendas/metas-vendas', description: 'Metas de venda por mês e vendedor, com atingimento.' },
      { id: 'gestao-comissoes', label: 'Comissões', href: '/erp/vendas/gestao-comissoes', description: 'Regras, comissões liberadas e pagamento aos vendedores.' },
    ],
  },
  {
    id: 'pdv', label: 'Frente de caixa', href: '/erp/pdv/turnos', icon: IconCashRegister,
    description: 'Turnos, vendas do balcão, autorizações e cadastro dos caixas.',
    modules: [
      { id: 'turnos', label: 'Turnos', href: '/erp/pdv/turnos', description: 'Abertura, fechamento e diferenças de cada caixa.' },
      { id: 'vendas-caixa', label: 'Vendas', href: '/erp/pdv/vendas-caixa', description: 'Vendas da frente de caixa, notas a resolver e estornos a confirmar.' },
      { id: 'autorizacoes', label: 'Autorizações e histórico', href: '/erp/pdv/autorizacoes', description: 'Pedidos dos operadores e ações registradas.' },
      { id: 'caixas', label: 'Caixas', href: '/erp/pdv/caixas', description: 'Cadastro dos caixas e ativação da frente de caixa.' },
    ],
  },
  {
    id: 'ecommerce', label: 'Ecommerce', href: '/erp/ecommerce/pedidos-loja', icon: IconBuildingStore,
    description: 'Lojas virtuais e marketplaces ligados ao estoque e às vendas.',
    modules: [
      { id: 'pedidos-loja', label: 'Pedidos', href: '/erp/ecommerce/pedidos-loja', description: 'Pedidos das lojas e a venda que saiu de cada um.' },
      { id: 'expedicao', label: 'Expedição', href: '/erp/ecommerce/expedicao', description: 'Vendas a separar e enviar, com rastreio e etiqueta.' },
      { id: 'anuncios', label: 'Anúncios', href: '/erp/ecommerce/anuncios', description: 'Anúncios de cada loja ligados aos produtos do ERP.' },
      { id: 'repasses', label: 'Repasses', href: '/erp/ecommerce/repasses', description: 'Tarifas e valor líquido de cada pedido.' },
      { id: 'lojas', label: 'Lojas', href: '/erp/ecommerce/lojas', description: 'Nuvemshop, Mercado Livre, Shopee, Amazon, Magalu, TikTok Shop, Shopify, WooCommerce e VTEX conectados.' },
    ],
  },
  {
    id: 'compras', label: 'Compras', href: '/erp/compras/pedidos-compra', icon: IconClipboardList,
    description: 'Ciclo de compras e recebimentos.',
    modules: [
      { id: 'pedidos-compra', label: 'Compras', href: '/erp/compras/pedidos-compra', description: 'Cotações, pedidos e compras efetivas.' },
      { id: 'sugestao-compra', label: 'Sugestão de compra', href: '/erp/compras/sugestao-compra', description: 'O que repor pelo estoque mínimo, agrupado por fornecedor, em um clique.' },
      { id: 'parcelas-a-pagar', label: 'Parcelas a pagar', href: '/erp/compras/parcelas-a-pagar', description: 'Parcelas originadas de compras.' },
      { id: 'notas-compra', label: 'Notas de compra', href: '/erp/compras/notas-compra', description: 'NF-e recebidas e vinculações.' },
      { id: 'notas-recebidas', label: 'Notas recebidas', href: '/erp/compras/notas-recebidas', description: 'NF-e emitidas contra o CNPJ da empresa: manifestação e importação como compra.' },
    ],
  },
  {
    id: 'estoque', label: 'Estoque', href: '/erp/estoque/posicao-estoque', icon: IconPackages,
    description: 'Saldos, reservas, movimentos e inventários.',
    modules: [
      { id: 'posicao-estoque', label: 'Situação', href: '/erp/estoque/posicao-estoque', description: 'Saldo e disponibilidade por local.' },
      { id: 'analise-estoque', label: 'Curva ABC e giro', href: '/erp/estoque/analise-estoque', description: 'Curva ABC, giro e cobertura em dias por produto.' },
      { id: 'lotes', label: 'Lotes e validade', href: '/erp/estoque/lotes', description: 'Saldo por lote, validade, saída pelo vencimento mais próximo e avisos.' },
      { id: 'numeros-serie', label: 'Números de série', href: '/erp/estoque/numeros-serie', description: 'Cada unidade por número de série: entrada, venda e situação.' },
      { id: 'movimentacoes', label: 'Movimentações', href: '/erp/estoque/movimentacoes', description: 'Extrato imutável de estoque.' },
      { id: 'inventarios', label: 'Inventários', href: '/erp/estoque/inventarios', description: 'Contagens e ajustes.' },
      { id: 'locais-estoque', label: 'Locais', href: '/erp/estoque/locais-estoque', description: 'Depósitos, lojas e pontos de estoque.' },
      { id: 'transferencias', label: 'Transferências', href: '/erp/estoque/transferencias', description: 'Movimentos entre locais.' },
      { id: 'kits', label: 'Kits', href: '/erp/estoque/kits', description: 'Composição de produtos.' },
      { id: 'conversoes-unidades', label: 'Conversões', href: '/erp/estoque/conversoes-unidades', description: 'Conversão entre unidades de compra e estoque.' },
    ],
  },
  {
    id: 'financeiro', label: 'Financeiro', href: '/erp/financeiro/contas-a-receber', icon: IconCashBanknote,
    description: 'Recebimentos, pagamentos, bancos e caixa.',
    modules: [
      { id: 'contas-a-receber', label: 'Contas a receber', href: '/erp/financeiro/contas-a-receber', description: 'Títulos e cobranças.' },
      { id: 'extrato', label: 'Extrato de movimentações', href: '/erp/financeiro/extrato', description: 'Receitas e despesas do período numa lista só, com saldo.' },
      { id: 'contas-a-pagar', label: 'Contas a pagar', href: '/erp/financeiro/contas-a-pagar', description: 'Compromissos e vencimentos.' },
      { id: 'aprovacoes', label: 'Aprovações', href: '/erp/financeiro/aprovacoes', description: 'Pagamentos, compras e descontos que esperam aprovação, com limites e histórico.' },
      { id: 'fluxo-projetado', label: 'Fluxo projetado', href: '/erp/financeiro/fluxo-projetado', description: 'Saldo dos próximos 90 dias com parcelas, recorrências e cenários de atraso.' },
      { id: 'lembretes-cobranca', label: 'Lembretes de cobrança', href: '/erp/financeiro/lembretes-cobranca', description: 'Lembretes por e-mail e WhatsApp antes e depois do vencimento, com histórico.' },
      { id: 'cartoes-corporativos', label: 'Cartão de crédito', href: '/erp/financeiro/cartoes-corporativos', description: 'Compras no cartão de crédito da empresa (lançadas ou importadas do OFX/CSV do banco), fechamento da fatura e pagamento.' },
      { id: 'contas-financeiras', label: 'Contas financeiras', href: '/erp/financeiro/contas-financeiras', description: 'Caixas, bancos, carteiras e cartões.' },
      { id: 'conciliacao-bancaria', label: 'Conciliação', href: '/erp/financeiro/conciliacao-bancaria', description: 'Extrato e lançamentos financeiros.' },
      { id: 'transferencias-financeiras', label: 'Transferências', href: '/erp/financeiro/transferencias-financeiras', description: 'Movimentos entre contas.' },
      { id: 'orcamento', label: 'Orçamento', href: '/erp/financeiro/orcamento', description: 'Orçamento anual por categoria e mês.' },
      { id: 'formas-pagamento', label: 'Formas de pagamento', href: '/erp/financeiro/formas-pagamento', description: 'Pix, boleto, cartão e a conta da maquininha (taxa e repasse).' },
      { id: 'fechamentos', label: 'Fechamentos', href: '/erp/financeiro/fechamentos', description: 'Bloqueio e reabertura de períodos operacionais.' },
    ],
  },
  {
    id: 'relatorios', label: 'Relatórios', href: '/erp/relatorios/dre', icon: IconReportAnalytics,
    description: 'Indicadores gerenciais do ERP.',
    modules: [
      { id: 'dre', label: 'DRE', href: '/erp/relatorios/dre', description: 'Resultado pelos grupos da DRE, por competência ou caixa.' },
      { id: 'fluxo-de-caixa', label: 'Fluxo de caixa', href: '/erp/relatorios/fluxo-de-caixa', description: 'Entradas e saídas realizadas e previstas, com saldo acumulado.' },
      { id: 'contas-em-atraso', label: 'Contas em atraso', href: '/erp/relatorios/contas-em-atraso', description: 'Quem deve à empresa e a quem a empresa deve, por faixa de atraso.' },
      { id: 'margem', label: 'Margem', href: '/erp/relatorios/margem', description: 'Quanto sobra por venda, produto/serviço e cliente depois do custo.' },
      { id: 'orcado-realizado', label: 'Orçado × realizado', href: '/erp/relatorios/orcado-realizado', description: 'Orçamento anual comparado ao realizado, na estrutura da DRE.' },
      { id: 'vendas', label: 'Vendas', href: '/erp/relatorios/vendas', description: 'Vendas por cliente, vendedor ou produto/serviço.' },
      { id: 'compras', label: 'Compras', href: '/erp/relatorios/compras', description: 'Compras por fornecedor ou categoria.' },
    ],
  },
]

export const ERP_NAVIGATION: ErpNavigationItem[] = navigation.map(section => ({
  ...section,
  modules: section.modules.filter(module => !isRetiredErpReport(module.id) && module.id !== 'automacoes'),
}))
ERP_NAVIGATION.find(section => section.id === 'cadastros')!.modules.push({
  id: 'automacoes', label: 'Rotinas e recorrências', href: '/erp/cadastros/automacoes', description: 'Execuções, resultados e próximas ocorrências.',
})

export function getErpSection(sectionId?: string) {
  return ERP_NAVIGATION.find((section) => section.id === sectionId) ?? ERP_NAVIGATION[0]
}

export function getErpModule(sectionId?: string, moduleId?: string) {
  const section = getErpSection(sectionId)
  if (section.id === 'overview') return undefined
  return section.modules.find((module) => module.id === moduleId) ?? section.modules[0]
}

/**
 * Pages that share one item of the menu and switch with tabs at the top (like Conta Azul and Omie group bank accounts,
 * transfers and reconciliation around the account, and keep the accounting setup apart).
 */
export type ErpTab = {
  id: string; label: string; section: ErpSectionId; module: string; href: string
  /** Aba de uso eventual: fica no menu "Mais" da barra. */
  more?: boolean
  /** Outras páginas da mesma área que abrem nesta aba (endereços antigos). */
  aliases?: string[]
  /** Só aparece para a empresa que vende isto (ver `companySells`). */
  sells?: 'produtos' | 'servicos'
  /** Páginas desta aba: viram as abas de baixo, logo acima da tabela (ErpSubTabs). */
  children?: ErpTab[]
}
export type ErpTabGroup = { id: string; label: string; tabs: ErpTab[] }

export const ERP_TAB_GROUPS: ErpTabGroup[] = [
  {
    // Painéis e relatórios num item só: a área na barra de cima e, embaixo, o resumo (painel) e os relatórios dela.
    // Orçado × realizado fica com o Orçamento, no Financeiro.
    id: 'meu-negocio', label: 'Meu Negócio',
    tabs: [
      { id: 'visao-geral', label: 'Visão geral', section: 'dashboards', module: 'visao-geral', href: '/erp' },
      {
        id: 'financeiro', label: 'Financeiro', section: 'dashboards', module: 'financeiro', href: '/erp/dashboards/financeiro',
        children: [
          { id: 'resumo', label: 'Resumo', section: 'dashboards', module: 'financeiro', href: '/erp/dashboards/financeiro' },
          { id: 'dre', label: 'DRE', section: 'relatorios', module: 'dre', href: '/erp/relatorios/dre' },
          { id: 'fluxo-de-caixa', label: 'Fluxo de caixa', section: 'relatorios', module: 'fluxo-de-caixa', href: '/erp/relatorios/fluxo-de-caixa' },
          { id: 'entradas-saidas', label: 'Entradas e saídas', section: 'dashboards', module: 'resultados', href: '/erp/dashboards/resultados' },
          { id: 'contas-em-atraso', label: 'Contas em atraso', section: 'relatorios', module: 'contas-em-atraso', href: '/erp/relatorios/contas-em-atraso' },
        ],
      },
      {
        id: 'vendas', label: 'Vendas', section: 'dashboards', module: 'vendas', href: '/erp/dashboards/vendas',
        children: [
          { id: 'resumo', label: 'Resumo', section: 'dashboards', module: 'vendas', href: '/erp/dashboards/vendas' },
          { id: 'relatorio', label: 'Relatório de vendas', section: 'relatorios', module: 'vendas', href: '/erp/relatorios/vendas' },
          { id: 'margem', label: 'Margem', section: 'relatorios', module: 'margem', href: '/erp/relatorios/margem' },
          { id: 'servicos', label: 'Serviços e contratos', section: 'dashboards', module: 'servicos', href: '/erp/dashboards/servicos' },
        ],
      },
      {
        id: 'compras', label: 'Compras', section: 'dashboards', module: 'compras', href: '/erp/dashboards/compras',
        children: [
          { id: 'resumo', label: 'Resumo', section: 'dashboards', module: 'compras', href: '/erp/dashboards/compras' },
          { id: 'relatorio', label: 'Relatório de compras', section: 'relatorios', module: 'compras', href: '/erp/relatorios/compras' },
        ],
      },
      { id: 'estoque', label: 'Estoque', section: 'dashboards', module: 'estoque', href: '/erp/dashboards/estoque' },
    ],
  },
  {
    // O dia a dia do banco. A conta em si é um cadastro (Cadastros › Financeiro › Contas bancárias).
    id: 'extrato', label: 'Extrato',
    tabs: [
      { id: 'extrato', label: 'Extrato', section: 'financeiro', module: 'extrato', href: '/erp/financeiro/extrato' },
      { id: 'conciliacao', label: 'Conciliação', section: 'financeiro', module: 'conciliacao-bancaria', href: '/erp/financeiro/conciliacao-bancaria' },
      { id: 'transferencias', label: 'Transferências', section: 'financeiro', module: 'transferencias-financeiras', href: '/erp/financeiro/transferencias-financeiras' },
    ],
  },
  {
    // A venda é uma lista só (produto, serviço ou os dois). Os endereços de quando produtos e serviços eram menus
    // separados continuam abrindo a mesma aba (`aliases`), já com o filtro do tipo.
    id: 'vendas', label: 'Vendas',
    tabs: [
      { id: 'vendas', label: 'Vendas', section: 'vendas', module: 'pedidos', href: '/erp/vendas/pedidos', aliases: ['vendas-servicos'] },
      { id: 'orcamentos', label: 'Orçamentos', section: 'vendas', module: 'orcamentos', href: '/erp/vendas/orcamentos', aliases: ['orcamentos-servicos'] },
      { id: 'contratos', label: 'Contratos', section: 'vendas', module: 'contratos', href: '/erp/vendas/contratos', aliases: ['contratos-produtos'] },
      { id: 'ordens-servico', label: 'Ordens de serviço', section: 'vendas', module: 'ordens-servico', href: '/erp/vendas/ordens-servico', sells: 'servicos' },
      { id: 'parcelas', label: 'Parcelas a receber', section: 'vendas', module: 'parcelas', href: '/erp/vendas/parcelas', aliases: ['parcelas-produtos', 'parcelas-servicos'] },
      {
        id: 'comissoes-metas', label: 'Comissões e metas', section: 'vendas', module: 'gestao-comissoes', href: '/erp/vendas/gestao-comissoes', more: true,
        children: [
          { id: 'comissoes', label: 'Comissões', section: 'vendas', module: 'gestao-comissoes', href: '/erp/vendas/gestao-comissoes' },
          { id: 'metas', label: 'Metas', section: 'vendas', module: 'metas-vendas', href: '/erp/vendas/metas-vendas' },
        ],
      },
    ],
  },
  {
    id: 'notas-fiscais', label: 'Notas fiscais',
    tabs: [
      { id: 'todas', label: 'Todas', section: 'vendas', module: 'documentos-fiscais', href: '/erp/vendas/documentos-fiscais' },
      { id: 'servico', label: 'Serviço (NFS-e)', section: 'vendas', module: 'notas-fiscais', href: '/erp/vendas/notas-fiscais', sells: 'servicos' },
      { id: 'produto', label: 'Produto (NF-e)', section: 'vendas', module: 'notas-produto', href: '/erp/vendas/notas-produto', sells: 'produtos' },
      { id: 'consumidor', label: 'Consumidor (NFC-e)', section: 'vendas', module: 'notas-consumidor', href: '/erp/vendas/notas-consumidor', sells: 'produtos' },
      { id: 'recebidas', label: 'Recebidas', section: 'compras', module: 'notas-recebidas', href: '/erp/compras/notas-recebidas' },
    ],
  },
  {
    id: 'pdv', label: 'Frente de caixa',
    tabs: [
      { id: 'turnos', label: 'Turnos', section: 'pdv', module: 'turnos', href: '/erp/pdv/turnos' },
      { id: 'vendas', label: 'Vendas', section: 'pdv', module: 'vendas-caixa', href: '/erp/pdv/vendas-caixa' },
      { id: 'autorizacoes', label: 'Autorizações e histórico', section: 'pdv', module: 'autorizacoes', href: '/erp/pdv/autorizacoes' },
      { id: 'caixas', label: 'Caixas', section: 'pdv', module: 'caixas', href: '/erp/pdv/caixas' },
    ],
  },
  {
    id: 'ecommerce', label: 'Ecommerce',
    tabs: [
      { id: 'pedidos', label: 'Pedidos', section: 'ecommerce', module: 'pedidos-loja', href: '/erp/ecommerce/pedidos-loja' },
      { id: 'expedicao', label: 'Expedição', section: 'ecommerce', module: 'expedicao', href: '/erp/ecommerce/expedicao' },
      { id: 'anuncios', label: 'Anúncios', section: 'ecommerce', module: 'anuncios', href: '/erp/ecommerce/anuncios' },
      { id: 'repasses', label: 'Repasses', section: 'ecommerce', module: 'repasses', href: '/erp/ecommerce/repasses' },
      { id: 'lojas', label: 'Lojas', section: 'ecommerce', module: 'lojas', href: '/erp/ecommerce/lojas' },
    ],
  },
  {
    id: 'fiscal', label: 'Fiscal e certificado',
    tabs: [
      { id: 'dados-fiscais', label: 'Fiscal e certificado', section: 'vendas', module: 'dados-fiscais', href: '/erp/vendas/dados-fiscais' },
      { id: 'regras-fiscais', label: 'Regras fiscais', section: 'vendas', module: 'regras-fiscais', href: '/erp/vendas/regras-fiscais' },
    ],
  },
  {
    id: 'orcamento-anual', label: 'Orçamento',
    tabs: [
      { id: 'orcamento', label: 'Orçamento', section: 'financeiro', module: 'orcamento', href: '/erp/financeiro/orcamento' },
      { id: 'orcado-realizado', label: 'Orçado × realizado', section: 'relatorios', module: 'orcado-realizado', href: '/erp/relatorios/orcado-realizado' },
    ],
  },
  {
    // O Estoque é um item só no menu; cada página dele é uma aba (kits, conversões e locais ficam em Cadastros).
    id: 'estoque', label: 'Estoque',
    tabs: [
      { id: 'situacao', label: 'Situação', section: 'estoque', module: 'posicao-estoque', href: '/erp/estoque/posicao-estoque' },
      { id: 'movimentacoes', label: 'Movimentações', section: 'estoque', module: 'movimentacoes', href: '/erp/estoque/movimentacoes' },
      { id: 'transferencias', label: 'Transferências', section: 'estoque', module: 'transferencias', href: '/erp/estoque/transferencias' },
      { id: 'inventarios', label: 'Inventários', section: 'estoque', module: 'inventarios', href: '/erp/estoque/inventarios' },
      { id: 'lotes', label: 'Lotes e validade', section: 'estoque', module: 'lotes', href: '/erp/estoque/lotes' },
      { id: 'numeros-serie', label: 'Números de série', section: 'estoque', module: 'numeros-serie', href: '/erp/estoque/numeros-serie' },
      { id: 'analise', label: 'Curva ABC e giro', section: 'estoque', module: 'analise-estoque', href: '/erp/estoque/analise-estoque' },
    ],
  },
  {
    // Cadastros num item só: três grupos na barra de cima e, logo acima da tabela, os cadastros do grupo aberto.
    id: 'cadastros', label: 'Cadastros',
    tabs: [
      {
        id: 'pessoas', label: 'Pessoas', section: 'cadastros', module: 'clientes', href: '/erp/cadastros/clientes',
        children: [
          { id: 'clientes', label: 'Clientes', section: 'cadastros', module: 'clientes', href: '/erp/cadastros/clientes' },
          { id: 'fornecedores', label: 'Fornecedores', section: 'cadastros', module: 'fornecedores', href: '/erp/cadastros/fornecedores' },
          { id: 'vendedores', label: 'Vendedores', section: 'cadastros', module: 'vendedores', href: '/erp/cadastros/vendedores' },
          { id: 'transportadoras', label: 'Transportadoras', section: 'cadastros', module: 'transportadoras', href: '/erp/cadastros/transportadoras' },
        ],
      },
      {
        id: 'produtos-servicos', label: 'Produtos e serviços', section: 'cadastros', module: 'produtos', href: '/erp/cadastros/produtos',
        children: [
          { id: 'produtos', label: 'Produtos', section: 'cadastros', module: 'produtos', href: '/erp/cadastros/produtos' },
          { id: 'servicos', label: 'Serviços', section: 'cadastros', module: 'servicos', href: '/erp/cadastros/servicos' },
          { id: 'categorias-cadastro', label: 'Categorias', section: 'cadastros', module: 'categorias-cadastro', href: '/erp/cadastros/categorias-cadastro' },
          { id: 'tabelas-preco', label: 'Tabelas de preço', section: 'vendas', module: 'tabelas-preco', href: '/erp/vendas/tabelas-preco' },
          { id: 'kits', label: 'Kits', section: 'estoque', module: 'kits', href: '/erp/estoque/kits' },
          { id: 'marcas', label: 'Marcas', section: 'cadastros', module: 'marcas', href: '/erp/cadastros/marcas' },
          { id: 'unidades', label: 'Unidades de medida', section: 'cadastros', module: 'unidades-medida', href: '/erp/cadastros/unidades-medida' },
          { id: 'conversoes', label: 'Conversões', section: 'estoque', module: 'conversoes-unidades', href: '/erp/estoque/conversoes-unidades' },
          { id: 'locais', label: 'Locais de estoque', section: 'estoque', module: 'locais-estoque', href: '/erp/estoque/locais-estoque' },
        ],
      },
      {
        id: 'financeiro', label: 'Financeiro', section: 'financeiro', module: 'contas-financeiras', href: '/erp/financeiro/contas-financeiras',
        children: [
          // O cartão de crédito é uma conta desta lista; a fatura dele abre daqui.
          { id: 'contas-bancarias', label: 'Contas bancárias', section: 'financeiro', module: 'contas-financeiras', href: '/erp/financeiro/contas-financeiras', aliases: ['cartoes-corporativos'] },
          { id: 'categorias', label: 'Categorias financeiras', section: 'cadastros', module: 'categorias', href: '/erp/cadastros/categorias' },
          { id: 'formas-pagamento', label: 'Formas de pagamento', section: 'financeiro', module: 'formas-pagamento', href: '/erp/financeiro/formas-pagamento' },
          { id: 'centros-custo', label: 'Centros de custo', section: 'cadastros', module: 'centros-custo', href: '/erp/cadastros/centros-custo' },
        ],
      },
    ],
  },
  {
    id: 'dados', label: 'Importar e exportar',
    tabs: [
      { id: 'importar', label: 'Importar e exportar', section: 'cadastros', module: 'importacoes', href: '/erp/cadastros/importacoes' },
      { id: 'rotinas', label: 'Rotinas e recorrências', section: 'cadastros', module: 'automacoes', href: '/erp/cadastros/automacoes' },
    ],
  },
  {
    id: 'contabilidade', label: 'Contabilidade',
    tabs: [
      { id: 'plano-de-contas', label: 'Plano de contas', section: 'cadastros', module: 'contas-contabeis', href: '/erp/cadastros/contas-contabeis' },
      { id: 'fechamentos', label: 'Fechamentos', section: 'financeiro', module: 'fechamentos', href: '/erp/financeiro/fechamentos' },
    ],
  },
]

/** O que a empresa vende, pelos cadastros e notas dela. Sem cadastro nenhum (empresa nova), mostra tudo. */
export type CompanySales = { produtos: boolean; servicos: boolean }
export function companySells(sales: CompanySales | null | undefined, kind?: 'produtos' | 'servicos') {
  return !kind || !sales || sales[kind] || !sales[kind === 'produtos' ? 'servicos' : 'produtos']
}

const isTab = (tab: ErpTab, sectionId?: string, moduleId?: string) => tab.section === sectionId && (tab.module === moduleId || Boolean(moduleId && tab.aliases?.includes(moduleId)))

/** The tab group a page belongs to, if any (also through a tab's second row). The home page (/erp) is the Visão geral tab. */
export function getErpTabGroup(sectionId?: string, moduleId?: string) {
  if (sectionId === 'overview') return ERP_TAB_GROUPS.find(group => group.id === 'meu-negocio')
  return ERP_TAB_GROUPS.find(group => group.tabs.some(tab => isTab(tab, sectionId, moduleId) || tab.children?.some(child => isTab(child, sectionId, moduleId))))
}

/** The open tab of a group and, when it has a second row, the open page in that row. */
export function getErpOpenTab(group: ErpTabGroup, sectionId?: string, moduleId?: string) {
  if (sectionId === 'overview') return { tab: group.tabs[0], child: null }
  const tab = group.tabs.find(item => isTab(item, sectionId, moduleId) || item.children?.some(child => isTab(child, sectionId, moduleId)))!
  return { tab, child: tab.children?.find(child => isTab(child, sectionId, moduleId)) ?? null }
}
