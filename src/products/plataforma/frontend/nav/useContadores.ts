// Números do menu (contas vencendo, a conciliar, notas com falha) e o que a empresa vende. Uma busca só por página,
// compartilhada entre o menu e as abas do ERP.
import { useEffect, useSyncExternalStore } from "react"

import type { CompanySales } from "@/products/erp/shared/navigation"

export type Contadores = { receber?: number; pagar?: number; conciliar?: number; notas?: number; vende?: CompanySales }

const VAZIO: Contadores = {}
let atual: Contadores = VAZIO
const ouvintes = new Set<() => void>()
const assinar = (fn: () => void) => { ouvintes.add(fn); return () => { ouvintes.delete(fn) } }
const mudar = (valor: Contadores) => { atual = valor; ouvintes.forEach((fn) => fn()) }

export const useContadores = () => useSyncExternalStore(assinar, () => atual, () => VAZIO)

/** Quem busca é o menu: ao trocar de página e a cada 5 minutos. */
export function useCarregarContadores(ligado: boolean, pagina: string) {
  useEffect(() => {
    if (!ligado) return
    const controller = new AbortController()
    const carregar = () => fetch("/api/erp/menu/contadores", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : VAZIO)).then((body) => mudar(body ?? VAZIO)).catch(() => undefined)
    void carregar()
    const timer = window.setInterval(carregar, 5 * 60 * 1000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [ligado, pagina])
}
