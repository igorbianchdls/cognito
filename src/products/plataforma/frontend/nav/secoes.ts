// The sections of the Otto menu and the shortcuts of "Novo". Each ERP item shows only to profiles with its capability.
import {
  IconActivity, IconAdjustments, IconChartPie, IconHome, IconReportAnalytics, IconTarget, IconApi, IconAppWindow, IconArchive, IconArrowsExchange, IconBasket, IconForms, IconPhoto, IconBellRinging, IconBolt, IconBriefcase, IconBug, IconBuildingSkyscraper, IconBulb, IconCalendar, IconCashBanknote, IconCategory, IconChartArea, IconChartAreaLine, IconCoin, IconCompass, IconCreditCard, IconDatabase, IconFileAnalytics, IconFileText, IconFlag, IconFlame, IconHeadphones, IconLayoutDashboard, IconMessageCircle, IconMessageQuestion, IconPlayerPlay, IconReceipt, IconShoppingCart, IconSparkles2, IconSpeakerphone, IconUser, IconUsers, IconUsersGroup, IconVideo, IconWorld,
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
  /** Número de pendências ao lado do item (contadores do menu). */
  badge?: "receber" | "pagar" | "conciliar"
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
    id: "marketing", title: "Marketing", items: [
      { title: "Editor", url: "/marketing/editor", icon: IconVideo },
      ...(RECURSOS.videos ? [{ title: "Vídeos", url: "/marketing/videos", icon: IconSparkles2 }] : []),
      { title: "Sound effects", url: "/marketing/sound-effects", icon: IconHeadphones },
    ],
  },
  {
    // Swipe (dezembro de 2026): anúncios guardados pela equipe para se inspirar. Concorrentes e Biblioteca entram aqui depois.
    id: "swipe", title: "Swipe", items: [
      { title: "Swipe File", url: "/marketing/swipe", icon: IconPhoto },
    ],
  },
  {
    id: "anuncios", title: "Anúncios", items: [
      { title: "Campanhas", url: "/marketing/anuncios/campanhas", icon: IconSpeakerphone },
      { title: "Criativos", url: "/marketing/anuncios/criativos", icon: IconPhoto },
      { title: "Públicos de anúncio", url: "/marketing/anuncios/publicos", icon: IconUsersGroup },
      { title: "Formulários de lead", url: "/marketing/anuncios/formularios", icon: IconForms },
      { title: "Resultados", url: "/marketing/anuncios/resultados", icon: IconChartAreaLine },
      { title: "Regras", url: "/marketing/anuncios/regras", icon: IconAdjustments },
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
      { title: "Tokens", url: "/configuracoes/api?produto=analytics", icon: IconApi },
    ],
  },
  {
    // Início do ERP: o resumo do dia, sem título de grupo.
    id: "inicio", title: "", items: [
      { title: "Início", url: "/erp", icon: IconHome, exactActive: true },
    ],
  },
  {
    // Vendas junta tudo, com o filtro Todos | Produtos | Serviços; Produtos e Serviços abrem as mesmas listas já separadas.
    id: "vendas", title: "", items: [
      {
        title: "Vendas", url: "/erp/vendas/todas-vendas", icon: IconReceipt, capability: "erp.vendas.visualizar",
        activePaths: ["/erp/vendas/todas-vendas", "/erp/vendas/todos-orcamentos", "/erp/vendas/todos-contratos", "/erp/vendas/todas-ordens", "/erp/vendas/todas-parcelas", "/erp/vendas/todas-notas"],
        tabs: [{ title: "Todos os orçamentos", url: "/erp/vendas/todos-orcamentos" }, { title: "Todas as vendas", url: "/erp/vendas/todas-vendas" }, { title: "Todos os contratos", url: "/erp/vendas/todos-contratos" }, { title: "Todas as ordens de serviço", url: "/erp/vendas/todas-ordens" }, { title: "Todas as parcelas a receber", url: "/erp/vendas/todas-parcelas" }, { title: "Todas as notas de venda", url: "/erp/vendas/todas-notas" }],
      },
      {
        // Orçamentos, vendas, contratos, parcelas e NF-e de produtos (a devolução se registra pela venda).
        title: "Produtos", url: "/erp/vendas/pedidos", icon: IconShoppingCart, capability: "erp.vendas.visualizar",
        activePaths: ["/erp/vendas/orcamentos", "/erp/vendas/pedidos", "/erp/vendas/contratos-produtos", "/erp/vendas/parcelas-produtos", "/erp/vendas/notas-produto"],
        tabs: [{ title: "Orçamentos", url: "/erp/vendas/orcamentos" }, { title: "Vendas de produtos", url: "/erp/vendas/pedidos" }, { title: "Contratos", url: "/erp/vendas/contratos-produtos" }, { title: "Parcelas a receber", url: "/erp/vendas/parcelas-produtos" }, { title: "Notas fiscais de produto", url: "/erp/vendas/notas-produto" }],
      },
      {
        // Orçamentos, vendas, contratos, OS, parcelas e NFS-e de serviços.
        title: "Serviços", url: "/erp/vendas/vendas-servicos", icon: IconBriefcase, capability: "erp.vendas.visualizar",
        activePaths: ["/erp/vendas/orcamentos-servicos", "/erp/vendas/vendas-servicos", "/erp/vendas/contratos", "/erp/vendas/ordens-servico", "/erp/vendas/parcelas-servicos", "/erp/vendas/notas-fiscais"],
        tabs: [{ title: "Orçamentos", url: "/erp/vendas/orcamentos-servicos" }, { title: "Vendas de serviços", url: "/erp/vendas/vendas-servicos" }, { title: "Contratos", url: "/erp/vendas/contratos" }, { title: "Ordens de serviço", url: "/erp/vendas/ordens-servico" }, { title: "Parcelas a receber", url: "/erp/vendas/parcelas-servicos" }, { title: "Notas fiscais de serviço", url: "/erp/vendas/notas-fiscais" }],
      },
      {
        title: "Comissões e metas", url: "/erp/vendas/gestao-comissoes", icon: IconTarget, capability: "erp.vendas.visualizar",
        activePaths: ["/erp/vendas/gestao-comissoes", "/erp/vendas/metas-vendas"],
        tabs: [{ title: "Comissões", url: "/erp/vendas/gestao-comissoes" }, { title: "Metas de venda", url: "/erp/vendas/metas-vendas" }],
      },
    ],
  },
  {
    id: "financeiro", title: "Financeiro", items: [
      { title: "Contas a receber", url: "/erp/financeiro/contas-a-receber", icon: IconCoin, capability: "erp.financeiro.visualizar", badge: "receber" },
      { title: "Contas a pagar", url: "/erp/financeiro/contas-a-pagar", icon: IconCreditCard, capability: "erp.financeiro.visualizar", badge: "pagar",
        activePaths: ["/erp/compras/parcelas-a-pagar"] },
      { title: "Extrato", url: "/erp/financeiro/extrato", icon: IconArrowsExchange, capability: "erp.financeiro.visualizar" },
      {
        title: "Contas bancárias", url: "/erp/financeiro/contas-financeiras", icon: IconCashBanknote, capability: "erp.financeiro.visualizar", badge: "conciliar",
        activePaths: ["/erp/financeiro/contas-financeiras", "/erp/financeiro/transferencias-financeiras", "/erp/financeiro/conciliacao-bancaria", "/erp/financeiro/cartoes-corporativos"],
        tabs: [{ title: "Transferências entre contas", url: "/erp/financeiro/transferencias-financeiras" }, { title: "Conciliação bancária", url: "/erp/financeiro/conciliacao-bancaria" }],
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
    // Um item só: situação, movimentos, inventários, lotes, séries, curva ABC e locais são abas da página de Estoque.
    id: "estoque", title: "Estoque", items: [
      {
        title: "Estoque", url: "/erp/estoque/posicao-estoque", icon: IconArchive, capability: "erp.estoque.visualizar",
        activePaths: ["/erp/estoque"], excludePaths: ["/erp/estoque/kits", "/erp/estoque/conversoes-unidades"],
        tabs: [{ title: "Situação do estoque", url: "/erp/estoque/posicao-estoque" }, { title: "Movimentações de estoque", url: "/erp/estoque/movimentacoes" },
          { title: "Transferências de estoque", url: "/erp/estoque/transferencias" }, { title: "Inventários", url: "/erp/estoque/inventarios" },
          { title: "Lotes e validade", url: "/erp/estoque/lotes" }, { title: "Números de série", url: "/erp/estoque/numeros-serie" },
          { title: "Curva ABC e giro", url: "/erp/estoque/analise-estoque" }, { title: "Locais de estoque", url: "/erp/estoque/locais-estoque" }],
      },
    ],
  },
  {
    id: "relatorios", title: "Relatórios", items: [
      {
        title: "Relatórios", url: "/erp/relatorios", icon: IconReportAnalytics, capability: "erp.relatorios.visualizar",
        activePaths: ["/erp/relatorios"], excludePaths: ["/erp/relatorios/orcado-realizado"],
        tabs: [{ title: "DRE", url: "/erp/relatorios/dre" }, { title: "Fluxo de caixa", url: "/erp/relatorios/fluxo-de-caixa" },
          { title: "Contas em atraso", url: "/erp/relatorios/contas-em-atraso" }, { title: "Margem", url: "/erp/relatorios/margem" },
          { title: "Relatório de vendas", url: "/erp/relatorios/vendas" }, { title: "Relatório de compras", url: "/erp/relatorios/compras" }],
      },
      { title: "Dashboards", url: "/erp/dashboards/visao-geral", icon: IconLayoutDashboard, capability: "erp.relatorios.visualizar", activePaths: ["/erp/dashboards"] },
    ],
  },
  {
    // Cadastros num item só (como a Conta Azul junta os cadastros em poucas telas): as abas ficam no alto da página
    // (ERP_TAB_GROUPS › cadastros). Os tabs abaixo servem à busca do menu.
    id: "cadastros", title: "Cadastros", items: [
      {
        title: "Cadastros", url: "/erp/cadastros/clientes", icon: IconCategory, capability: "erp.cadastros.visualizar",
        activePaths: ["/erp/cadastros/clientes", "/erp/cadastros/fornecedores", "/erp/cadastros/produtos", "/erp/cadastros/servicos", "/erp/cadastros/categorias",
          "/erp/cadastros/centros-custo", "/erp/cadastros/vendedores", "/erp/cadastros/transportadoras", "/erp/financeiro/formas-pagamento",
          "/erp/vendas/tabelas-preco", "/erp/estoque/kits", "/erp/cadastros/unidades-medida", "/erp/cadastros/marcas", "/erp/estoque/conversoes-unidades"],
        excludePaths: ["/erp/cadastros/categorias-cadastro"],
        tabs: [{ title: "Clientes", url: "/erp/cadastros/clientes" }, { title: "Fornecedores", url: "/erp/cadastros/fornecedores" },
          { title: "Produtos", url: "/erp/cadastros/produtos" }, { title: "Serviços", url: "/erp/cadastros/servicos" },
          { title: "Categorias financeiras", url: "/erp/cadastros/categorias" }, { title: "Centros de custo", url: "/erp/cadastros/centros-custo" },
          { title: "Vendedores", url: "/erp/cadastros/vendedores" }, { title: "Transportadoras", url: "/erp/cadastros/transportadoras" },
          { title: "Formas de pagamento", url: "/erp/financeiro/formas-pagamento" }, { title: "Tabelas de preço", url: "/erp/vendas/tabelas-preco" },
          { title: "Kits", url: "/erp/estoque/kits" }, { title: "Unidades de medida", url: "/erp/cadastros/unidades-medida" },
          { title: "Marcas", url: "/erp/cadastros/marcas" }, { title: "Conversões de unidade", url: "/erp/estoque/conversoes-unidades" }],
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
          "/erp/vendas/documentos-fiscais", "/erp/cadastros/importacoes", "/erp/cadastros/automacoes"],
        tabs: [{ title: "Notas fiscais e certificado", url: "/configuracoes?secao=notas" }, { title: "E-mail de venda", url: "/configuracoes?secao=vendas" },
          { title: "Verificar estoque ao criar venda", url: "/configuracoes?secao=estoque" }, { title: "Aprovações e lembretes", url: "/configuracoes?secao=financeiro" },
          { title: "Plano de contas e fechamentos", url: "/configuracoes?secao=contabilidade" }, { title: "Importar e exportar", url: "/configuracoes?secao=importar" },
          { title: "Tokens", url: "/configuracoes/api?produto=erp" }],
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
  { title: "Nova venda de produto", url: "/erp/vendas/pedidos?novo=venda", capability: "erp.vendas.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova venda de serviço", url: "/erp/vendas/vendas-servicos?novo=venda", capability: "erp.vendas.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo orçamento", url: "/erp/vendas/orcamentos?novo=orcamento", capability: "erp.vendas.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova receita", url: "/erp/financeiro/contas-a-receber?novo=1", capability: "erp.financeiro.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova despesa", url: "/erp/financeiro/contas-a-pagar?novo=1", capability: "erp.financeiro.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Nova compra", url: "/erp/compras/pedidos-compra?novo=1", capability: "erp.compras.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo cliente", url: "/erp/cadastros/clientes?novo=1", capability: "erp.cadastros.gerenciar", categorias: ["gestao", "clinica", "completo"] },
  { title: "Novo produto", url: "/erp/cadastros/produtos?novo=1", capability: "erp.cadastros.gerenciar", categorias: ["gestao", "clinica", "completo"] },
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
export type ProdutoId = "clinica" | "erp" | "marketing" | "crm" | "notas" | "analytics"
export type Produto = { id: ProdutoId; nome: string; inicio: string; secoes: SecaoId[]; caminhos: string[] }
export const produtos: Produto[] = [
  { id: "clinica", nome: "Clínica", inicio: "/clinica/agenda", secoes: ["clinica"], caminhos: ["/clinica"] },
  { id: "erp", nome: "ERP", inicio: "/erp", secoes: ["inicio", "vendas", "financeiro", "compras", "estoque", "relatorios", "cadastros", "ajustes"], caminhos: ["/erp"] },
  { id: "marketing", nome: "Marketing", inicio: "/marketing/editor", secoes: ["marketing", "swipe", "anuncios"], caminhos: ["/marketing", "/drive"] },
  { id: "crm", nome: "CRM", inicio: "/atendimento", secoes: ["crm"], caminhos: ["/atendimento", "/crm", "/automacoes"] },
  { id: "notas", nome: "Notas", inicio: "/notas", secoes: ["notas"], caminhos: ["/notas", "/artefatos"] },
  { id: "analytics", nome: "Analytics", inicio: "/analytics", secoes: ["analytics"], caminhos: ["/analytics"] },
]
/** Os produtos que a categoria da empresa usa, na ordem das abas. */
export const produtosDaCategoria = (categoria: Categoria) =>
  produtos.filter((p) => p.secoes.some((s) => secoesPorCategoria[categoria].includes(s)))
/** O produto da página atual (ou undefined, em telas comuns como Configurações). */
export const produtoDaPagina = (pathname: string) =>
  produtos.find((p) => p.caminhos.some((c) => matches(pathname, c)))
