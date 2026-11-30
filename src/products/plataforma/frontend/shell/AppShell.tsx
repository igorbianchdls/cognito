import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { NotasProvider } from "@/products/notas/frontend/NotasProvider"
import { AppSidebar } from "../nav/Sidebar"
import { AbrirMenu } from "./AbrirMenu"

/**
 * The frame of every Otto screen: the menu on the left and the screen on the right, with no bar on top (like Notion):
 * the account, inbox, search and settings live in the menu; AbrirMenu brings the menu back when it is closed.
 * insetClassName styles the right side (background, full height…); defaultOpen starts the menu open or closed.
 * notas: the screen is inside Notas (or "artefatos", the gallery): the Notas state wraps the menu and the page, so the
 * Notas tab of the menu shows the same page tree the page uses.
 */
export function AppShell({ children, insetClassName, defaultOpen, notas }: {
  children: React.ReactNode; insetClassName?: string; defaultOpen?: boolean; notas?: boolean | "artefatos"
}) {
  const conteudo = <>
    <AppSidebar />
    <SidebarInset className={cn("min-w-0 pt-[var(--app-header-h)]", insetClassName)}>
      <AbrirMenu />
      {children}
    </SidebarInset>
  </>
  return <SidebarProvider defaultOpen={defaultOpen}>
    {notas ? <NotasProvider semBarraLateral={notas === "artefatos"}>{conteudo}</NotasProvider> : conteudo}
  </SidebarProvider>
}
