// The sections of the Otto menu and the shortcuts of "Novo". Each ERP item shows only to profiles with its capability.
import {
  IconAdjustments, IconBuildingStore, IconChartPie, IconHome, IconArchive, IconArrowsExchange, IconBasket, IconBellRinging, IconBolt, IconBriefcase, IconCalendar, IconCashRegister, IconCategory, IconChartArea, IconCoin, IconCreditCard, IconFileText, IconMessageCircle, IconShoppingCart, IconUser, IconUsers,
} from "@tabler/icons-react"

import type { ErpCapability } from "@/products/erp/shared/professionalContracts"
import type { Categoria, SecaoId } from "../../shared/categorias"
import { secoesPorCategoria } from "../../shared/categorias"

export type IconComponent = React.ComponentType<{ className?: string; style?: React.CSSProperties }>
export type NavigationItem = {
  title: string
  url: string
  icon?: IconComponent
  /** Other pages that belong to this item and keep it highlighted. */
  activePaths?: string[]
  /** Pages under the item's url that belong to another item. */
  excludePaths?: string[]
  /** Pages shown as tabs inside the item: found by the search, not listed in the menu. */
  /** Páginas do item na busca do menu; `capabilities` esconde as que o perfil não abre. */
  tabs?: { title: string; url: string; capabilities?: ErpCapability[] }[]
  /** Outras palavras que acham o item na busca. */
  busca?: string
  exactActive?: boolean
  capability?: ErpCapability
  /** Não aparece para quem tem esta capacidade (o mesmo recurso já está em outro item). */
  unlessCapability?: ErpCapability
  /** Número de pendências ao lado do item (contadores do menu). */
  badge?: "receber" | "pagar" | "conciliar" | "notas"
  children?: NavigationItem[]
}
/** alwaysOpen: the section has no open/close arrow; its items always show. */
export type Section = { id: SecaoId; title: string; items: NavigationItem[]; alwaysOpen?: boolean; collapsedByDefault?: boolean }

/** The sections that open and close. Each ERP item shows only to profiles with its capability. */
export const sections: Section[] = [
  {
    // Clínica (dezembro de 2026): só aparece para empresas da categoria "clinica".
    id: "clinica", title: "Clínica", items: [
      { title: "Agenda", url: "/clinica/agenda", icon: IconCalendar },
      { title: "Pacientes", url: "/clinica/pacientes", icon: IconUsers },
      { title: "Lista de espera", url: "/clinica/espera", icon: IconBellRinging },
      { title: "Cobranças", url: "/clinica/financeiro", icon: IconCoin },
      { title: "Convênios", url: "/clinica/convenios", icon: IconFileText },
      { title: "Configurações", url: "/clinica/configuracoes", icon: IconAdjustments },
    ],
  },
  {
    // Meu Negócio: a visão geral, os painéis e os relatórios de cada área, em abas (ERP_TAB_GROUPS › meu-negocio).
    id: "inicio", title: "", items: [
      {
        title: "Meu Negócio", url: "/erp", icon: IconHome, exactActive: true, busca: "início relatórios dashboards painel visão geral",
        activePaths: ["/erp/dashboards", "/erp/relatorios"], excludePaths: ["/erp/relatorios/orcado-realizado"],
        tabs: ([["Resumo do financeiro", "/erp/dashboards/financeiro", "erp.financeiro.visualizar"], ["DRE", "/erp/relatorios/dre"], ["Fluxo de caixa", "/erp/relatorios/fluxo-de-caixa"],
          ["Entradas e saídas", "/erp/dashboards/resultados", "erp.financeiro.visualizar"], ["Contas em atraso", "/erp/relatorios/contas-em-atraso"],
          ["Resumo de vendas", "/erp/dashboards/vendas", "erp.vendas.visualizar"], ["Relatório de vendas", "/erp/relatorios/vendas"], ["Margem", "/erp/relatorios/margem"],
          ["Serviços e contratos", "/erp/dashboards/servicos", "erp.vendas.visualizar"], ["Resumo de compras", "/erp/dashboards/compras", "erp.compras.visualizar"],
          ["Relatório de compras", "/erp/relatorios/compras"], ["Resumo do estoque", "/erp/dashboards/estoque", "erp.estoque.visualizar"],
        ] as [string, string, ErpCapability?][]).map(([title, url, area]) => ({ title, url, capabilities: ["erp.relatorios.visualizar", ...(area ? [area] : [])] as ErpCapability[] })),
      },
    ],
  },
  {
    // Uma venda só, de produtos, serviços ou os dois; as notas têm item próprio, com o aviso das que falharam.
    id: "vendas", title: "", items: [
      {
        title: "Vendas", url: "/erp/vendas/pedidos", icon: IconShoppingCart, capability: "erp.vendas.visualizar",
        activePaths: ["/erp/vendas/pedidos", "/erp/vendas/vendas-servicos", "/erp/vendas/orcamentos", "/erp/vendas/orcamentos-servicos", "/erp/vendas/contratos", "/erp/vendas/contratos-produtos",
          "/erp/vendas/ordens-servico", "/erp/vendas/parcelas", "/erp/vendas/parcelas-produtos", "/erp/vendas/parcelas-servicos", "/erp/vendas/gestao-comissoes", "/erp/vendas/metas-vendas"],
        tabs: [{ title: "Orçamentos", url: "/erp/vendas/orcamentos" }, { title: "Contratos", url: "/erp/vendas/contratos" }, { title: "Ordens de serviço", url: "/erp/vendas/ordens-servico" },
          { title: "Parcelas a receber", url: "/erp/vendas/parcelas" }, { title: "Comissões", url: "/erp/vendas/gestao-comissoes" }, { title: "Metas de venda", url: "/erp/vendas/metas-vendas" }],
      },
      {
        title: "Notas fiscais", url: "/erp/vendas/documentos-fiscais", icon: IconFileText, capability: "erp.vendas.visualizar", badge: "notas",
        activePaths: ["/erp/vendas/documentos-fiscais", "/erp/vendas/notas-fiscais", "/erp/vendas/notas-produto", "/erp/vendas/notas-consumidor", "/erp/compras/notas-recebidas"],
        tabs: [{ title: "Notas de serviço (NFS-e)", url: "/erp/vendas/notas-fiscais" }, { title: "Notas de produto (NF-e)", url: "/erp/vendas/notas-produto" },
          { title: "Notas ao consumidor (NFC-e)", url: "/erp/vendas/notas-consumidor" }, { title: "Pacote do contador", url: "/erp/vendas/documentos-fiscais" }],
      },
      {
        // Frente de caixa. Só aparece na empresa liberada. Quem só opera o caixa vai direto para a tela de venda.
        title: "Frente de caixa", url: "/erp/pdv/turnos", icon: IconCashRegister, capability: "erp.pdv.supervisionar", activePaths: ["/erp/pdv"],
        tabs: [{ title: "Turnos do caixa", url: "/erp/pdv/turnos" }, { title: "Vendas da frente de caixa", url: "/erp/pdv/vendas-caixa" }, { title: "Autorizações da frente de caixa", url: "/erp/pdv/autorizacoes" }, { title: "Caixas", url: "/erp/pdv/caixas" }],
      },
      { title: "Frente de caixa", url: "/pdv", icon: IconCashRegister, capability: "erp.pdv.operar", unlessCapability: "erp.pdv.supervisionar" },
    ],
  },
  {
    // Lojas virtuais e marketplaces: pedidos, expedição, anúncios, repasses e lojas são abas da mesma página.
    id: "ecommerce", title: "", items: [
      {
        title: "Ecommerce", url: "/erp/ecommerce/pedidos-loja", icon: IconBuildingStore, capability: "erp.vendas.visualizar", activePaths: ["/erp/ecommerce"],
        tabs: [{ title: "Pedidos das lojas", url: "/erp/ecommerce/pedidos-loja" }, { title: "Expedição", url: "/erp/ecommerce/expedicao" }, { title: "Anúncios", url: "/erp/ecommerce/anuncios" },
          { title: "Repasses", url: "/erp/ecommerce/repasses" }, { title: "Lojas e marketplaces", url: "/erp/ecommerce/lojas" }],
      },
    ],
  },
  {
    id: "financeiro", title: "Financeiro", items: [
      { title: "Contas a receber", url: "/erp/financeiro/contas-a-receber", icon: IconCoin, capability: "erp.financeiro.visualizar", badge: "receber" },
      { title: "Contas a pagar", url: "/erp/financeiro/contas-a-pagar", icon: IconCreditCard, capability: "erp.financeiro.visualizar", badge: "pagar",
        activePaths: ["/erp/compras/parcelas-a-pagar"] },
      {
        // Conciliar e transferir são o dia a dia do banco; a conta em si fica em Cadastros › Financeiro.
        title: "Extrato", url: "/erp/financeiro/extrato", icon: IconArrowsExchange, capability: "erp.financeiro.visualizar", badge: "conciliar",
        activePaths: ["/erp/financeiro/extrato", "/erp/financeiro/conciliacao-bancaria", "/erp/financeiro/transferencias-financeiras"],
        tabs: [{ title: "Conciliação bancária", url: "/erp/financeiro/conciliacao-bancaria" }, { title: "Transferências entre contas", url: "/erp/financeiro/transferencias-financeiras" }],
      },
      {
        title: "Orçamento", url: "/erp/financeiro/orcamento", icon: IconChartPie, capability: "erp.financeiro.visualizar",
        activePaths: ["/erp/financeiro/orcamento", "/erp/relatorios/orcado-realizado"],
        tabs: [{ title: "Orçado × realizado", url: "/erp/relatorios/orcado-realizado" }],
      },
    ],
  },
  {
    id: "compras", title: "Compras", items: [
      {
        // Um item só, sem abas: os cartões da página filtram cotação, pedido, compra e cancelada; notas e sugestão são botões dela.
        title: "Compras", url: "/erp/compras/pedidos-compra", icon: IconBasket, capability: "erp.compras.visualizar",
        activePaths: ["/erp/compras/pedidos-compra", "/erp/compras/notas-compra", "/erp/compras/notas-recebidas", "/erp/compras/sugestao-compra"],
        tabs: [{ title: "Notas de compra", url: "/erp/compras/notas-compra" }, { title: "Notas recebidas", url: "/erp/compras/notas-recebidas" },
          { title: "Sugestão de compra", url: "/erp/compras/sugestao-compra" }],
      },
    ],
  },
  {
    // Um item só: situação, movimentos, inventários, lotes, séries e curva ABC são abas da página de Estoque.
    id: "estoque", title: "Estoque", items: [
      {
        title: "Estoque", url: "/erp/estoque/posicao-estoque", icon: IconArchive, capability: "erp.estoque.visualizar",
        activePaths: ["/erp/estoque"], excludePaths: ["/erp/estoque/kits", "/erp/estoque/conversoes-unidades", "/erp/estoque/locais-estoque"],
        tabs: [{ title: "Situação do estoque", url: "/erp/estoque/posicao-estoque" }, { title: "Movimentações de estoque", url: "/erp/estoque/movimentacoes" },
          { title: "Transferências de estoque", url: "/erp/estoque/transferencias" }, { title: "Inventários", url: "/erp/estoque/inventarios" },
          { title: "Lotes e validade", url: "/erp/estoque/lotes" }, { title: "Números de série", url: "/erp/estoque/numeros-serie" },
          { title: "Curva ABC e giro", url: "/erp/estoque/analise-estoque" }],
      },
    ],
  },
  {
    // Cadastros num item só: os grupos (Pessoas, Produtos e serviços, Financeiro) são abas no alto da página e os
    // cadastros do grupo, abas acima da tabela (ERP_TAB_GROUPS › cadastros). Os tabs abaixo servem à busca do menu.
    id: "cadastros", title: "Cadastros", items: [
      {
        title: "Cadastros", url: "/erp/cadastros/clientes", icon: IconCategory, capability: "erp.cadastros.visualizar",
        activePaths: ["/erp/cadastros/clientes", "/erp/cadastros/fornecedores", "/erp/cadastros/vendedores", "/erp/cadastros/transportadoras",
          "/erp/cadastros/produtos", "/erp/cadastros/servicos", "/erp/cadastros/categorias-cadastro", "/erp/vendas/tabelas-preco", "/erp/estoque/kits", "/erp/cadastros/marcas",
          "/erp/cadastros/unidades-medida", "/erp/estoque/conversoes-unidades", "/erp/estoque/locais-estoque",
          "/erp/financeiro/contas-financeiras", "/erp/financeiro/cartoes-corporativos", "/erp/cadastros/categorias", "/erp/financeiro/formas-pagamento", "/erp/cadastros/centros-custo"],
        tabs: [{ title: "Clientes", url: "/erp/cadastros/clientes" }, { title: "Fornecedores", url: "/erp/cadastros/fornecedores" },
          { title: "Vendedores", url: "/erp/cadastros/vendedores" }, { title: "Transportadoras", url: "/erp/cadastros/transportadoras" },
          { title: "Produtos", url: "/erp/cadastros/produtos" }, { title: "Serviços", url: "/erp/cadastros/servicos" },
          { title: "Categorias de cadastro", url: "/erp/cadastros/categorias-cadastro" }, { title: "Tabelas de preço", url: "/erp/vendas/tabelas-preco" },
          { title: "Kits", url: "/erp/estoque/kits" }, { title: "Marcas", url: "/erp/cadastros/marcas" }, { title: "Unidades de medida", url: "/erp/cadastros/unidades-medida" },
          { title: "Conversões de unidade", url: "/erp/estoque/conversoes-unidades" }, { title: "Locais de estoque", url: "/erp/estoque/locais-estoque" },
          { title: "Contas bancárias", url: "/erp/financeiro/contas-financeiras" }, { title: "Categorias financeiras", url: "/erp/cadastros/categorias" },
          { title: "Formas de pagamento", url: "/erp/financeiro/formas-pagamento" }, { title: "Centros de custo", url: "/erp/cadastros/centros-custo" }],
      },
      {
        // Quem vê o financeiro mas não os cadastros entra direto nas contas bancárias.
        title: "Cadastros", url: "/erp/financeiro/contas-financeiras", icon: IconCategory, capability: "erp.financeiro.visualizar", unlessCapability: "erp.cadastros.visualizar",
        activePaths: ["/erp/financeiro/contas-financeiras", "/erp/financeiro/cartoes-corporativos", "/erp/financeiro/formas-pagamento"],
        tabs: [{ title: "Contas bancárias", url: "/erp/financeiro/contas-financeiras" }, { title: "Formas de pagamento", url: "/erp/financeiro/formas-pagamento" }],
      },
    ],
  },
  {
    // Uma página só de Configurações (como no Conta Azul), a mesma da engrenagem; as telas do ERP que ela abre
    // (fiscal, contabilidade, importação) acendem este item.
    id: "ajustes", title: "Configurações", items: [
      {
        title: "Configurações", url: "/configuracoes?secao=notas", icon: IconAdjustments,
        activePaths: ["/configuracoes", "/erp/vendas/dados-fiscais", "/erp/vendas/regras-fiscais", "/erp/cadastros/contas-contabeis", "/erp/financeiro/fechamentos",
          "/erp/cadastros/importacoes", "/erp/cadastros/automacoes"],
        tabs: [{ title: "Notas fiscais e certificado", url: "/configuracoes?secao=notas" }, { title: "E-mail de venda", url: "/configuracoes?secao=vendas" },
          { title: "Verificar estoque ao criar venda", url: "/configuracoes?secao=estoque" }, { title: "Aprovações e lembretes", url: "/configuracoes?secao=financeiro" },
          { title: "Plano de contas e fechamentos", url: "/configuracoes?secao=contabilidade" }, { title: "Importar e exportar", url: "/configuracoes?secao=importar" },
          { title: "Tokens", url: "/configuracoes/api?produto=erp" }],
      },
    ],
  },
  {
    // O CRM é um produto só (dezembro de 2026): conversas, contatos, vendas e automações. Os endereços continuam os de
    // quando eram três (/atendimento, /crm e /automacoes). Na caixa de entrada, o menu mostra também pastas, canais e
    // etiquetas (MenuAtendimento).
    id: "crm", title: "CRM", items: [
      { title: "Conversas", url: "/atendimento", icon: IconMessageCircle, exactActive: true },
      { title: "Contatos", url: "/crm/contatos", icon: IconUser, children: [
        { title: "Pessoas", url: "/crm/contatos" },
        { title: "Empresas", url: "/crm/empresas" },
      ] },
      { title: "Vendas", url: "/crm/negocios", icon: IconBriefcase, children: [
        { title: "Funil", url: "/crm/negocios" },
        { title: "Atividades", url: "/crm/atividades" },
        { title: "Painel do vendedor", url: "/crm/painel-vendedor" },
      ] },
      { title: "Automações", url: "/automacoes/jornadas", icon: IconBolt, children: [
        { title: "Jornadas", url: "/automacoes/jornadas" },
        { title: "WhatsApp", url: "/automacoes/whatsapp" },
        { title: "Instagram", url: "/automacoes/instagram" },
        { title: "E-mail", url: "/automacoes/email" },
        { title: "SMS", url: "/automacoes/sms" },
        { title: "Públicos", url: "/automacoes/publicos" },
        { title: "Resultados", url: "/automacoes/resultados" },
      ] },
      { title: "Relatórios", url: "/crm/relatorios", icon: IconChartArea },
      { title: "Configurações", url: "/crm/configuracoes", icon: IconAdjustments, children: [
        { title: "Geral", url: "/crm/configuracoes" },
        { title: "Canais", url: "/atendimento/canais" },
      ] },
    ],
  },
]

/** "Novo" in the header: the most common records, for the categories that have them. */
export const createActions: { title: string; url: string; capability?: ErpCapability; categorias: Categoria[] }[] = [
  { title: "Novo agendamento", url: "/clinica/agenda?novo=1", categorias: ["clinica"] },
  { title: "Novo paciente", url: "/clinica/pacientes?novo=1", categorias: ["clinica"] },
  { title: "Nova venda", url: "/erp/vendas/pedidos?novo=venda", capability: "erp.vendas.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo orçamento", url: "/erp/vendas/orcamentos?novo=orcamento", capability: "erp.vendas.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova receita", url: "/erp/financeiro/contas-a-receber?novo=1", capability: "erp.financeiro.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova despesa", url: "/erp/financeiro/contas-a-pagar?novo=1", capability: "erp.financeiro.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova compra", url: "/erp/compras/pedidos-compra?novo=1", capability: "erp.compras.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo cliente", url: "/erp/cadastros/clientes?novo=1", capability: "erp.cadastros.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo produto", url: "/erp/cadastros/produtos?novo=1", capability: "erp.cadastros.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo contato", url: "/crm/contatos", categorias: ["atendimento", "completo"] },
]

const matches = (pathname: string, path: string) => pathname === path || pathname.startsWith(path + "/")
export function isActive(item: NavigationItem, pathname: string): boolean {
  if (item.excludePaths?.some((path) => matches(pathname, path))) return false
  if (item.activePaths?.some((path) => matches(pathname, path))) return true
  if (item.children?.some((child) => isActive(child, pathname))) return true
  return item.exactActive ? pathname === item.url : matches(pathname, item.url)
}

/**
 * Os produtos do Otto: as abas de ícones no alto do menu (como Home/Chat/Calendário no Notion). Cada um mostra as
 * suas seções; a aba aberta é a do produto da página atual. Produto sem seção na categoria da empresa não aparece.
 */
export type ProdutoId = "clinica" | "erp" | "crm"
export type Produto = { id: ProdutoId; nome: string; inicio: string; secoes: SecaoId[]; caminhos: string[] }
export const produtos: Produto[] = [
  { id: "clinica", nome: "Clínica", inicio: "/clinica/agenda", secoes: ["clinica"], caminhos: ["/clinica"] },
  { id: "erp", nome: "ERP", inicio: "/erp", secoes: ["inicio", "vendas", "ecommerce", "financeiro", "compras", "estoque", "cadastros", "ajustes"], caminhos: ["/erp"] },
  { id: "crm", nome: "CRM", inicio: "/atendimento", secoes: ["crm"], caminhos: ["/atendimento", "/crm", "/automacoes"] },
]
/** Os produtos que a categoria da empresa usa, na ordem das abas. */
export const produtosDaCategoria = (categoria: Categoria) =>
  produtos.filter((p) => p.secoes.some((s) => secoesPorCategoria[categoria].includes(s)))
/** O produto da página atual (ou undefined, em telas comuns como Configurações). */
export const produtoDaPagina = (pathname: string) =>
  produtos.find((p) => p.caminhos.some((c) => matches(pathname, c)))
