"use client"

import { usePathname } from "next/navigation"
import { useOrganization } from "@clerk/nextjs"

import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { AuthUserMenu } from "@/products/auth/frontend/components/AuthUserMenu"
import { roleLabel } from "../empresa/Seletor"

/**
 * The bar at the top of every screen, right of the menu: the button that opens the menu when it is closed and the
 * person's account. Inbox, search, help and settings live in the menu (like Notion). Its height is --app-header-h
 * (globals.css), which full-height screens subtract.
 */
export function AppHeader({ className }: { className?: string }) {
  const pathname = usePathname()
  const { membership } = useOrganization()
  const { state } = useSidebar()
  // Nas Notas a própria página mostra o botão de abrir o menu quando ele está fechado (como no Notion).
  const notas = pathname === "/notas" || pathname.startsWith("/notas/")
  return (
    <header className={cn("sticky top-0 z-30 flex h-[var(--app-header-h)] shrink-0 items-center gap-1 border-b border-black/[0.06] bg-white px-3", className)}>
      <SidebarTrigger className={cn(state === "collapsed" && !notas ? "" : "md:hidden")} title="Abrir o menu (Ctrl+B)" />
      <div className="flex-1" />
      <AuthUserMenu variant="header" subtitle={membership?.role ? roleLabel[membership.role] ?? "Membro" : undefined} />
    </header>
  )
}
