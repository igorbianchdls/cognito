import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { AppSidebar } from "../nav/Sidebar"
import { AbrirMenu } from "./AbrirMenu"

/**
 * The frame of every Otto screen: the menu on the left and the screen on the right, with no bar on top (like Notion):
 * the account, inbox, search and settings live in the menu; AbrirMenu brings the menu back when it is closed.
 * insetClassName styles the right side (background, full height…); defaultOpen starts the menu open or closed.
 */
export function AppShell({ children, insetClassName, defaultOpen }: {
  children: React.ReactNode; insetClassName?: string; defaultOpen?: boolean
}) {
  return <SidebarProvider defaultOpen={defaultOpen}>
    <AppSidebar />
    <SidebarInset className={cn("min-w-0 pt-[var(--app-header-h)]", insetClassName)}>
      <AbrirMenu />
      {children}
    </SidebarInset>
  </SidebarProvider>
}
