'use client'
// Chamadas às rotas /api/marketing/... das telas de Automações e Anúncios.
import { useCallback, useEffect, useState } from 'react'

export async function chamar<T = Record<string, unknown>>(metodo: string, url: string, corpo?: unknown): Promise<{ ok: true; dados: T } | { ok: false; erro: string }> {
  const r = await fetch(url, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined }).catch(() => null)
  if (!r) return { ok: false, erro: 'Sem conexão. Tente de novo.' }
  const d = await r.json().catch(() => ({})) as T & { erro?: string }
  return r.ok ? { ok: true, dados: d } : { ok: false, erro: d.erro ?? 'Não foi possível concluir.' }
}

/** Lê uma rota e guarda o resultado; recarregar() busca de novo. */
export function useApi<T>(url: string | null) {
  const [dados, setDados] = useState<T | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [versao, setVersao] = useState(0)
  useEffect(() => {
    if (!url) return
    let vivo = true
    void chamar<T>('GET', url).then(r => { if (!vivo) return; if (r.ok) { setDados(r.dados); setErro(null) } else setErro(r.erro) })
    return () => { vivo = false }
  }, [url, versao])
  const recarregar = useCallback(() => setVersao(v => v + 1), [])
  return { dados, erro, recarregar }
}

export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR')
export const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '—')
export const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
