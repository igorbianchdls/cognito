"use client"

import { PanelLeft } from "lucide-react"

import { useSidebar } from "@/components/ui/sidebar"

/**
 * As telas não têm barra no topo (como no Notion): quando o menu está fechado, este botão no canto de cima, à
 * esquerda, abre o menu de volta. No celular ele fica sempre (o menu é uma gaveta).
 */
export function AbrirMenu() {
  const { state, isMobile, toggleSidebar } = useSidebar()
  if (!isMobile && state === "expanded") return null
  return (
    <button type="button" onClick={toggleSidebar} aria-label="Abrir o menu" title="Abrir o menu (Ctrl+B)"
      className="fixed left-2 top-2 z-40 grid size-8 place-items-center rounded-md bg-white/90 text-[rgba(55,53,47,.65)] shadow-[0_0_0_1px_rgba(15,15,15,.06),0_2px_6px_rgba(15,15,15,.08)] backdrop-blur hover:bg-[#f1f1ef] hover:text-[#37352f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2383e2]/40">
      <PanelLeft className="size-[18px]" strokeWidth={1.8} />
    </button>
  )
}
