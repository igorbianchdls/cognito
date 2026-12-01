// The sections of the Otto menu and the shortcuts of "Novo". Each ERP item shows only to profiles with its capability.
import {
  IconActivity, IconAdjustments, IconApi, IconAppWindow, IconArchive, IconArrowsExchange, IconArticle, IconBasket, IconBellRinging, IconBolt, IconBook, IconBriefcase, IconBriefcase2, IconBug, IconBuildingSkyscraper, IconBulb, IconCalendar, IconCalendarDollar, IconCashBanknote, IconCategory, IconChartArea, IconChartAreaLine, IconClipboardCheck, IconClipboardList, IconCoin, IconCompass, IconCreditCard, IconDatabase, IconFileAnalytics, IconFileImport, IconFileInvoice, IconFileText, IconFilter, IconFlag, IconFlame, IconHeadphones, IconLayoutDashboard, IconMessageCircle, IconMessageQuestion, IconPlayerPlay, IconReceipt, IconRuler, IconShoppingCart, IconSparkles2, IconSpeakerphone, IconTag, IconTransfer, IconTruck, IconUser, IconUsers, IconUsersGroup, IconVideo, IconWorld,
} from "@tabler/icons-react"

import type { ErpCapability } from "@/products/erp/shared/professionalContracts"
import type { Categoria, SecaoId } from "../../shared/categorias"
import { secoesPorCategoria } from "../../shared/categorias"
import { RECURSOS } from "../../shared/recursos"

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
  tabs?: { title: string; url: string }[]
  exactActive?: boolean
  capability?: ErpCapability
  children?: NavigationItem[]
}
/** alwaysOpen: the section has no open/close arrow; its items always show. */
export type Section = { id: SecaoId; title: string; items: NavigationItem[]; alwaysOpen?: boolean }

/** The sections that open and close. Each ERP item shows only to profiles with its capability. */
export const sections: Section[] = [
  {
    id: "marketing", title: "Marketing", items: [
      { title: "Editor", url: "/marketing/editor", icon: IconVideo },
      ...(RECURSOS.videos ? [{ title: "Vídeos", url: "/marketing/videos", icon: IconSparkles2 }] : []),
      { title: "Sound effects", url: "/marketing/sound-effects", icon: IconHeadphones },
    ],
  },
  {
    id: "analytics", title: "Analytics", items: [
      { title: "Visão geral", url: "/analytics", icon: IconChartAreaLine, exactActive: true },
      { title: "Tempo real", url: "/analytics/tempo-real", icon: IconActivity },
      { title: "Insights", url: "/analytics/insights", icon: IconBulb },
      { title: "Painéis", url: "/analytics/paineis", icon: IconLayoutDashboard },
      { title: "Pessoas", url: "/analytics/pessoas", icon: IconUsers },
      { title: "Coortes", url: "/analytics/coortes", icon: IconUsersGroup },
      { title: "Contas", url: "/analytics/contas", icon: IconBuildingSkyscraper },
      { title: "Explorações", url: "/analytics/exploracoes", icon: IconCompass },
      { title: "Mapa de calor", url: "/analytics/mapa", icon: IconFlame },
      { title: "Gravações", url: "/analytics/gravacoes", icon: IconPlayerPlay },
      { title: "Flags e testes", url: "/analytics/flags", icon: IconFlag },
      { title: "Pesquisas", url: "/analytics/pesquisas", icon: IconMessageQuestion },
      { title: "Erros", url: "/analytics/erros", icon: IconBug },
      { title: "SQL", url: "/analytics/sql", icon: IconDatabase },
      { title: "Alertas", url: "/analytics/alertas", icon: IconBellRinging },
      { title: "Relatório da semana", url: "/analytics/relatorio", icon: IconFileAnalytics },
      { title: "Eventos", url: "/analytics/eventos", icon: IconBolt },
      { title: "Sites e apps", url: "/analytics/sites", icon: IconWorld },
      { title: "API e chaves", url: "/analytics/api", icon: IconApi },
    ],
  },
  {
    id: "vendas", title: "Vendas", items: [
      { title: "Vendas e orçamentos", url: "/erp/vendas/pedidos", icon: IconShoppingCart, capability: "erp.vendas.visualizar" },
      { title: "Ordens de serviço", url: "/erp/vendas/ordens-servico", icon: IconClipboardList, capability: "erp.vendas.visualizar" },
      { title: "Contratos", url: "/erp/vendas/contratos", icon: IconArticle, capability: "erp.vendas.visualizar" },
      { title: "Notas de serviço", url: "/erp/vendas/notas-fiscais", icon: IconReceipt, capability: "erp.vendas.visualizar" },
      // Atalho: a mesma lista de Contas a receber, como no menu de vendas do Conta Azul.
      { title: "Parcelas a receber", url: "/erp/financeiro/contas-a-receber", icon: IconCoin, capability: "erp.financeiro.visualizar" },
    ],
  },
  {
    id: "compras", title: "Compras", items: [
      { title: "Pedidos de compra", url: "/erp/compras/pedidos-compra", icon: IconBasket, capability: "erp.compras.visualizar" },
      { title: "Notas de compra", url: "/erp/compras/notas-compra", icon: IconFileInvoice, capability: "erp.compras.visualizar" },
      { title: "Parcelas a pagar", url: "/erp/compras/parcelas-a-pagar", icon: IconCalendarDollar, capability: "erp.compras.visualizar" },
    ],
  },
  {
    id: "estoque", title: "Estoque", items: [
      { title: "Situação", url: "/erp/estoque/posicao-estoque", icon: IconArchive, capability: "erp.estoque.visualizar" },
      { title: "Movimentações", url: "/erp/estoque/movimentacoes", icon: IconArrowsExchange, capability: "erp.estoque.visualizar" },
      { title: "Inventários", url: "/erp/estoque/inventarios", icon: IconClipboardCheck, capability: "erp.estoque.visualizar" },
      { title: "Transferências", url: "/erp/estoque/transferencias", icon: IconTransfer, capability: "erp.estoque.visualizar" },
    ],
  },
  {
    id: "financeiro", title: "Financeiro", items: [
      { title: "Contas a pagar", url: "/erp/financeiro/contas-a-pagar", icon: IconCreditCard, capability: "erp.financeiro.visualizar" },
      { title: "Contas a receber", url: "/erp/financeiro/contas-a-receber", icon: IconCoin, capability: "erp.financeiro.visualizar" },
      { title: "Extrato de movimentações", url: "/erp/financeiro/extrato", icon: IconArrowsExchange, capability: "erp.financeiro.visualizar" },
      {
        title: "Contas bancárias", url: "/erp/financeiro/contas-financeiras", icon: IconCashBanknote, capability: "erp.financeiro.visualizar",
        activePaths: ["/erp/financeiro/contas-financeiras", "/erp/financeiro/transferencias-financeiras", "/erp/financeiro/conciliacao-bancaria"],
        tabs: [{ title: "Transferências", url: "/erp/financeiro/transferencias-financeiras" }, { title: "Conciliação", url: "/erp/financeiro/conciliacao-bancaria" }],
      },
      {
        title: "Contabilidade", url: "/erp/cadastros/contas-contabeis", icon: IconBook, capability: "erp.financeiro.visualizar",
        activePaths: ["/erp/cadastros/contas-contabeis", "/erp/financeiro/fechamentos"],
        tabs: [{ title: "Plano de contas", url: "/erp/cadastros/contas-contabeis" }, { title: "Fechamentos", url: "/erp/financeiro/fechamentos" }],
      },
    ],
  },
  {
    // O que as outras áreas usam: um lugar só para clientes, fornecedores, produtos, serviços e afins.
    id: "cadastros", title: "Cadastros", items: [
      { title: "Clientes", url: "/erp/cadastros/clientes", icon: IconUser, capability: "erp.cadastros.visualizar" },
      { title: "Fornecedores", url: "/erp/cadastros/fornecedores", icon: IconTruck, capability: "erp.cadastros.visualizar" },
      { title: "Produtos", url: "/erp/cadastros/produtos", icon: IconTag, capability: "erp.cadastros.visualizar" },
      { title: "Serviços", url: "/erp/cadastros/servicos", icon: IconBriefcase2, capability: "erp.cadastros.visualizar" },
      { title: "Vendedores", url: "/erp/cadastros/vendedores", icon: IconBriefcase, capability: "erp.cadastros.visualizar" },
      { title: "Transportadoras", url: "/erp/cadastros/transportadoras", icon: IconTruck, capability: "erp.cadastros.visualizar" },
      { title: "Centros de custo", url: "/erp/cadastros/centros-custo", icon: IconFilter, capability: "erp.cadastros.visualizar" },
      { title: "Unidades de medida", url: "/erp/cadastros/unidades-medida", icon: IconRuler, capability: "erp.cadastros.visualizar" },
      { title: "Marcas", url: "/erp/cadastros/marcas", icon: IconTag, capability: "erp.cadastros.visualizar" },
      { title: "Categorias financeiras", url: "/erp/cadastros/categorias", icon: IconCategory, capability: "erp.cadastros.visualizar" },
      {
        title: "Importar e exportar", url: "/erp/cadastros/importacoes", icon: IconFileImport, capability: "erp.cadastros.visualizar",
        activePaths: ["/erp/cadastros/importacoes", "/erp/cadastros/automacoes"],
        tabs: [{ title: "Rotinas e recorrências", url: "/erp/cadastros/automacoes" }],
      },
    ],
  },
  ...(RECURSOS.notas ? [{
    id: "notas" as const, title: "Notas", items: [
      { title: "Notas", url: "/notas", icon: IconFileText },
      { title: "Artefatos", url: "/artefatos", icon: IconAppWindow },
    ],
  }] : []),
  {
    id: "crm", title: "CRM", items: [
      { title: "Caixa de entrada", url: "/crm", icon: IconMessageCircle, exactActive: true },
      { title: "Contatos", url: "/crm/contatos", icon: IconUser },
      { title: "Empresas", url: "/crm/empresas", icon: IconBuildingSkyscraper },
      { title: "Negócios", url: "/crm/negocios", icon: IconBriefcase },
      { title: "Atividades", url: "/crm/atividades", icon: IconCalendar },
      { title: "Automações", url: "/crm/automacoes", icon: IconBolt },
      { title: "Disparos", url: "/crm/disparos", icon: IconSpeakerphone },
      { title: "Segmentos", url: "/crm/segmentos", icon: IconFilter },
      { title: "Relatórios", url: "/crm/relatorios", icon: IconChartArea },
      { title: "Canais", url: "/crm/canais", icon: IconArrowsExchange },
      { title: "Configurações", url: "/crm/configuracoes", icon: IconAdjustments },
    ],
  },
]

/** "Novo" in the header: the most common records, for the categories that have them. */
export const createActions: { title: string; url: string; capability?: ErpCapability; categorias: Categoria[] }[] = [
  { title: "Novo pedido de venda", url: "/erp/vendas/pedidos", capability: "erp.vendas.visualizar", categorias: ["gestao", "completo"] },
  { title: "Novo orçamento", url: "/erp/vendas/pedidos?tipo=orcamento", capability: "erp.vendas.visualizar", categorias: ["gestao", "completo"] },
  { title: "Nova conta a pagar", url: "/erp/financeiro/contas-a-pagar", capability: "erp.financeiro.visualizar", categorias: ["gestao", "completo"] },
  { title: "Nova conta a receber", url: "/erp/financeiro/contas-a-receber", capability: "erp.financeiro.visualizar", categorias: ["gestao", "completo"] },
  { title: "Novo vídeo", url: "/marketing/editor", categorias: ["marketing", "completo"] },
  { title: "Novo contato", url: "/crm/contatos", categorias: ["atendimento", "completo"] },
  ...(RECURSOS.videos ? [{ title: "Gerar vídeo com IA", url: "/marketing/videos", categorias: ["marketing", "completo"] as Categoria[] }] : []),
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
export type ProdutoId = "erp" | "marketing" | "crm" | "notas" | "analytics"
export type Produto = { id: ProdutoId; nome: string; inicio: string; secoes: SecaoId[]; caminhos: string[] }
export const produtos: Produto[] = [
  { id: "erp", nome: "ERP", inicio: "/erp", secoes: ["financeiro", "vendas", "cadastros", "compras", "estoque"], caminhos: ["/erp"] },
  { id: "marketing", nome: "Marketing", inicio: "/marketing/editor", secoes: ["marketing"], caminhos: ["/marketing", "/drive"] },
  { id: "crm", nome: "CRM", inicio: "/crm", secoes: ["crm"], caminhos: ["/crm"] },
  { id: "notas", nome: "Notas", inicio: "/notas", secoes: ["notas"], caminhos: ["/notas", "/artefatos"] },
  { id: "analytics", nome: "Analytics", inicio: "/analytics", secoes: ["analytics"], caminhos: ["/analytics"] },
]
/** Os produtos que a categoria da empresa usa, na ordem das abas. */
export const produtosDaCategoria = (categoria: Categoria) =>
  produtos.filter((p) => p.secoes.some((s) => secoesPorCategoria[categoria].includes(s)))
/** O produto da página atual (ou undefined, em telas comuns como Configurações). */
export const produtoDaPagina = (pathname: string) =>
  produtos.find((p) => p.caminhos.some((c) => matches(pathname, c)))
