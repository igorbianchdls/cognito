"use client"

// O menu do Otto, no visual da barra lateral do Notion:
//   topo: recolher o menu | caixa de entrada e "Novo"
//   "Buscar" com Ctrl+K
//   abas dos produtos em ícones (ERP, Marketing, CRM, Notas, Analytics); a aberta mostra o nome, como "Home" no Notion
//   a lista do produto aberto (na aba Notas, a árvore de páginas; no Atendimento, pastas, caixas e etiquetas)
//   rodapé: empresa | conta da pessoa, ajuda e configurações (as telas não têm barra no topo)
import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { Building2, ChartLine, ChevronRight, FileText, Megaphone, MessagesSquare, PanelLeft, Search, Settings, SquarePen, Stethoscope, CircleHelp, Users, Workflow } from "lucide-react"

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Sidebar, useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { CompanySwitcher, roleLabel } from "../empresa/Seletor"
import { useOrganization } from "@clerk/nextjs"
import { AuthUserMenu } from "@/products/auth/frontend/components/AuthUserMenu"
import { createActions, isActive, produtoDaPagina, produtosDaCategoria, sections, type NavigationItem, type ProdutoId } from "./secoes"
import { useEmpresaAtiva } from "../empresa/useEmpresaAtiva"
import { useErpAccess } from "@/products/erp/frontend/hooks/useErpAccess"
import type { ErpCapability } from "@/products/erp/shared/professionalContracts"
import { useNotasOpcional } from "@/products/notas/frontend/NotasProvider"
import { ArvoreNotas } from "@/products/notas/frontend/ArvoreNotas"
import { MenuAtendimento } from "@/products/crm/frontend/atendimento/MenuAtendimento"
import x from "./sidebar.module.css"

const BADGE_TEXT: Record<string, (n: number) => string> = {
  receber: (n) => `${n} recebimento(s) vencendo até hoje`, pagar: (n) => `${n} pagamento(s) vencendo até hoje`,
  conciliar: (n) => `${n} lançamento(s) do banco para conciliar`,
}
const FECHADAS_KEY = "otto.menu.gruposFechados"
function lerFechados(): Record<string, boolean> {
  try { return JSON.parse(window.localStorage.getItem(FECHADAS_KEY) || "{}") } catch { return {} }
}

const ICONES: Record<ProdutoId, React.ComponentType<{ size?: number; strokeWidth?: number }>> = {
  clinica: Stethoscope, erp: Building2, marketing: Megaphone, automacoes: Workflow, atendimento: MessagesSquare, crm: Users, notas: FileText, analytics: ChartLine,
}

function Item({ item, pathname, onNavigate, count }: { item: NavigationItem; pathname: string; onNavigate: (url: string) => void; count?: number }) {
  const active = isActive(item, pathname)
  const childActive = item.children?.find((child) => isActive(child, pathname))
  return <li>
    <button type="button" className={cn(x.item, active && !childActive && x.itemOn)} aria-current={active ? "page" : undefined} onClick={() => onNavigate(item.url)}>
      {item.icon ? <item.icon /> : null}<span>{item.title}</span>
      {count ? <em className={x.pendencias} title={BADGE_TEXT[item.badge!]?.(count)} aria-label={BADGE_TEXT[item.badge!]?.(count)}>{count > 99 ? "99+" : count}</em> : null}
    </button>
    {item.children && active ? <ul>
      {item.children.map((child) => <li key={child.url}>
        <button type="button" className={cn(x.item, x.sub, isActive(child, pathname) && x.itemOn)} aria-current={isActive(child, pathname) ? "page" : undefined}
          onClick={() => onNavigate(child.url)}><span>{child.title}</span></button>
      </li>)}
    </ul> : null}
  </li>
}

export function AppSidebar({ className, style, ...props }: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname()
  const router = useRouter()
  const access = useErpAccess()
  const notas = useNotasOpcional()
  const { membership } = useOrganization()
  const { toggleSidebar, isMobile, setOpenMobile } = useSidebar()
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")

  // A categoria da empresa decide os produtos (abas); o perfil do ERP esconde o que não permite.
  const { categoria } = useEmpresaAtiva()
  const allowed = (item: { capability?: ErpCapability }) => !item.capability || access.can(item.capability)
  const grupos = (secoes: string[]) => secoes.flatMap((id) => sections.filter((s) => s.id === id))
    .map((section) => ({ section, items: section.items.filter(allowed) })).filter((g) => g.items.length)
  const abas = produtosDaCategoria(categoria).filter((p) => grupos(p.secoes).length > 0 || (access.loading && p.id === "erp"))
  const daPagina = produtoDaPagina(pathname)?.id
  // A aba aberta é a do produto da página; clicar em outra abre o início daquele produto.
  const [aba, setAba] = React.useState<ProdutoId | undefined>(daPagina)
  React.useEffect(() => { if (daPagina) setAba(daPagina) }, [daPagina])
  const aberta = abas.find((p) => p.id === aba) ?? abas.find((p) => p.id === daPagina) ?? abas[0]
  const compacto = abas.length > 6

  // Grupos que abrem e fecham; a escolha fica guardada neste navegador. Um grupo com a página atual sempre aparece aberto.
  const [fechados, setFechados] = React.useState<Record<string, boolean>>({})
  React.useEffect(() => { setFechados(lerFechados()) }, []) // eslint-disable-line react-hooks/set-state-in-effect
  const estaFechado = (section: { id: string; collapsedByDefault?: boolean }) => fechados[section.id] ?? Boolean(section.collapsedByDefault)
  const alternar = (section: { id: string; collapsedByDefault?: boolean }) => setFechados((atual) => {
    const proximo = { ...atual, [section.id]: !(atual[section.id] ?? Boolean(section.collapsedByDefault)) }
    try { window.localStorage.setItem(FECHADAS_KEY, JSON.stringify(proximo)) } catch { /* sem armazenamento: vale só nesta visita */ }
    return proximo
  })

  // Contadores do financeiro (vencendo até hoje, a conciliar). Atualiza ao trocar de página e a cada 5 minutos.
  const podeVerFinanceiro = access.can("erp.financeiro.visualizar")
  const [contadores, setContadores] = React.useState<Record<string, number>>({})
  React.useEffect(() => {
    if (!podeVerFinanceiro || aba !== "erp") return
    const controller = new AbortController()
    const carregar = () => fetch("/api/erp/menu/contadores", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : {})).then((body) => setContadores(body ?? {})).catch(() => undefined)
    void carregar()
    const timer = window.setInterval(carregar, 5 * 60 * 1000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [podeVerFinanceiro, aba, pathname])

  const shortcuts = createActions.filter((action) => action.categorias.includes(categoria) && allowed(action))
  const searchable = abas.flatMap((p) => grupos(p.secoes)).flatMap(({ section, items }) => items.flatMap((item) => [
    { ...item, context: section.title }, ...(item.children ?? []).map((child) => ({ ...child, icon: undefined, context: item.title })),
    ...(item.tabs ?? []).map((tab) => ({ title: tab.title, url: tab.url, icon: undefined, context: item.title })),
  ]))
  const searchResults = searchable.filter((item) =>
    ((item.context ?? "") + " " + item.title).toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR")))

  const fecharNoCelular = React.useCallback(() => { if (isMobile) setOpenMobile(false) }, [isMobile, setOpenMobile])
  const navigate = (url: string) => {
    setSearchOpen(false)
    setQuery("")
    // "Novo" (…?novo=) na própria página: a tela já montada não relê o endereço; recarrega para abrir o formulário.
    if (url.includes("novo=") && url.split("?")[0] === pathname) { window.location.assign(url); return }
    router.push(url)
    fecharNoCelular()
  }
  // Nas Notas, Buscar abre a busca das páginas (a mesma do Ctrl+K de lá); no resto, a busca do menu.
  const buscar = () => { if (notas && aberta?.id === "notas") notas.setBuscaAberta(true); else setSearchOpen(true) }

  React.useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      // Uma tela com busca própria (Notas) já tratou o atalho: não abre as duas.
      if (event.defaultPrevented) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [])

  return (
    <>
      <Sidebar collapsible="offcanvas" className={cn("border-r-0", className)}
        style={{ "--sidebar-width": "256px", ...style } as React.CSSProperties} {...props}>
        <nav className={x.menu} aria-label="Menu do Otto">
          <div className={x.topo}>
            <button type="button" className={x.icone} onClick={toggleSidebar} aria-label="Recolher o menu" title="Recolher o menu (Ctrl+B)">
              <PanelLeft size={18} strokeWidth={1.8} />
            </button>
            <span className={x.espaco} />
            {/* Sem nada para criar (perfil só de consulta), o botão "Novo" não aparece. */}
            {shortcuts.length || (notas && aberta?.id === "notas") ? <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={x.icone} title="Novo" aria-label="Novo"><SquarePen size={18} strokeWidth={1.8} /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {notas && aberta?.id === "notas" ? <DropdownMenuItem onSelect={() => { void notas.criar({ espaco: notas.arvore?.pode_editar_equipe === false ? "particular" : "equipe" }); fecharNoCelular() }}>Nova página</DropdownMenuItem> : null}
                {shortcuts.map((action) => <DropdownMenuItem key={action.title} onSelect={() => navigate(action.url)}>{action.title}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu> : null}
          </div>

          <button type="button" className={x.busca} onClick={buscar}>
            <Search size={16} strokeWidth={1.8} /><span>Buscar</span><kbd>Ctrl+K</kbd>
          </button>

          {/* Com mais de 6 produtos o nome não cabe ao lado do ícone: as abas ficam só com ícones e o nome vai para o alto da lista. */}
          {abas.length > 1 ? <div className={cn(x.abas, compacto && x.abasCompactas)} role="tablist" aria-label="Produtos">
            {abas.map((p) => {
              const Icone = ICONES[p.id], on = p.id === aberta?.id
              return <button key={p.id} type="button" role="tab" aria-selected={on} title={p.nome} aria-label={p.nome}
                className={cn(x.aba, on && x.abaOn)} onClick={() => { setAba(p.id); if (p.id !== daPagina) navigate(p.inicio) }}>
                <Icone size={18} strokeWidth={on ? 2 : 1.8} />{on && !compacto ? <span>{p.nome}</span> : null}
              </button>
            })}
          </div> : null}

          <div className={x.lista} role="tabpanel" aria-label={aberta?.nome}>
            {compacto && aberta ? <div className={x.produto}>{aberta.nome}</div> : null}
            {access.error ? <p className={x.aviso} role="alert">Não foi possível carregar o menu. <button type="button" onClick={access.refresh}>Tentar de novo</button></p> : null}
            {aberta?.id === "notas" && notas ? <ArvoreNotas aoAbrir={fecharNoCelular} /> : null}
            {aberta?.id === "atendimento" ? <MenuAtendimento aoNavegar={fecharNoCelular} /> : null}
            {aberta && !(aberta.id === "notas" && notas) && aberta.id !== "atendimento" ? (access.loading && aberta.id === "erp"
              ? <p className={x.aviso} role="status">Carregando menu…</p>
              : grupos(aberta.secoes).map(({ section, items }, _i, todos) => {
                const temAtual = items.some((item) => isActive(item, pathname))
                // Grupo de um item só com o mesmo nome (Estoque): o título repetiria o item, então não aparece.
                const titulo = items.length === 1 && items[0].title === section.title ? "" : section.title
                const recolhivel = todos.length > 1 && Boolean(titulo) && !section.alwaysOpen
                const aberto = !recolhivel || temAtual || !estaFechado(section)
                return <div key={section.id} className={x.grupo} role="group" aria-label={section.title || undefined}>
                  {todos.length > 1 && titulo ? (recolhivel
                    ? <button type="button" className={cn(x.titulo, x.tituloBotao)} aria-expanded={aberto} disabled={temAtual} onClick={() => alternar(section)}>
                        <span>{section.title}</span><ChevronRight className={cn(x.seta, aberto && x.setaAberta)} size={14} />
                      </button>
                    : <div className={x.titulo}>{section.title}</div>) : null}
                  {aberto ? <ul>{items.map((item) => <Item key={item.url + item.title} item={item} pathname={pathname} onNavigate={navigate}
                    count={item.badge ? contadores[item.badge] : undefined} />)}</ul> : null}
                </div>
              })) : null}
          </div>

          <div className={x.rodape}>
            <div className={x.empresa}><CompanySwitcher /></div>
            <AuthUserMenu variant="header" subtitle={membership?.role ? roleLabel[membership.role] ?? "Membro" : undefined} />
            <button type="button" className={x.icone} title="Ajuda" aria-label="Ajuda" onClick={() => setSearchOpen(true)}><CircleHelp size={18} strokeWidth={1.8} /></button>
            <Link href="/configuracoes" onClick={fecharNoCelular} className={cn(x.icone, pathname.startsWith("/configuracoes") && x.iconeOn)} title="Configurações" aria-label="Configurações">
              <Settings size={18} strokeWidth={1.8} />
            </Link>
          </div>
        </nav>
      </Sidebar>

      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="top-[18%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
          <DialogHeader className="sr-only"><DialogTitle>Pesquisar no Otto</DialogTitle></DialogHeader>
          <div className="flex items-center gap-3 border-b px-4">
            <Search className="size-5 text-[#777]" strokeWidth={1.7} />
            <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Pesquisar páginas e recursos…"
              className="h-14 border-0 px-0 text-[15px] shadow-none focus-visible:ring-0" />
          </div>
          <div className="max-h-[360px] overflow-y-auto p-2">
            {searchResults.length ? searchResults.map((item) => (
              <button type="button" key={(item.context ?? "") + "-" + item.title + item.url} onClick={() => navigate(item.url)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-[#f4f4f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#111]">
                {item.icon ? <item.icon className="size-4 text-[#777]" /> : <span className="size-4" />}
                <span className="min-w-0 flex-1 truncate text-[14px] text-[#222]">{item.title}</span>
                {item.context ? <span className="text-[12px] text-[#8a8a8a]">{item.context}</span> : null}
              </button>
            )) : <p className="px-3 py-8 text-center text-[14px] text-[#777]">Nenhuma página encontrada.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
