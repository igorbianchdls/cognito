import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { NotasProvider } from "@/products/notas/frontend/NotasProvider"
import { AppSidebar } from "../nav/Sidebar"
import { AppHeader } from "./AppHeader"

/**
 * The frame of every Otto screen: the menu on the left and, on the right, the top bar over the screen's content.
 * insetClassName styles the right side (background, full height…); defaultOpen starts the menu open or closed.
 * notas: the screen is inside Notas (or "artefatos", the gallery): the Notas state wraps the menu and the page, so the
 * Notas tab of the menu shows the same page tree the page uses.
 */
export function AppShell({ children, insetClassName, defaultOpen, notas }: {
  children: React.ReactNode; insetClassName?: string; defaultOpen?: boolean; notas?: boolean | "artefatos"
}) {
  const conteudo = <>
    <AppSidebar />
    <SidebarInset className={cn("min-w-0", insetClassName)}>
      <AppHeader />
      {children}
    </SidebarInset>
  </>
  return <SidebarProvider defaultOpen={defaultOpen}>
    {notas ? <NotasProvider semBarraLateral={notas === "artefatos"}>{conteudo}</NotasProvider> : conteudo}
  </SidebarProvider>
}
