'use client'
// As telas novas do CRM falam com a API v1 (/api/crm/v1) com o login do navegador: as mesmas operações da API, do CLI e
// do conector, com as mesmas regras.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOrganization } from '@clerk/nextjs'
import type { DefCampo, Entidade } from '../shared/campos'

export class ErroCrm extends Error { constructor(message: string, public status: number, public codigo?: string) { super(message) } }

export async function crm<T = any>(metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', caminho: string, dados?: Record<string, unknown>): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let url = `/api/crm/v1${caminho}`
  const init: RequestInit = { method: metodo, headers: {} }
  if (dados && metodo === 'GET') {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(dados)) if (v !== undefined && v !== null && v !== '') q.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
    if (q.size) url += `?${q}`
  } else if (metodo !== 'GET') { init.body = JSON.stringify(dados ?? {}); init.headers = { 'content-type': 'application/json' } }
  const r = await fetch(url, init).catch(() => null)
  if (!r) throw new ErroCrm('Sem conexão. Tente de novo.', 0)
  const corpo = await r.json().catch(() => ({})) as { erro?: string; codigo?: string }
  if (!r.ok) throw new ErroCrm(corpo.erro ?? 'Não foi possível concluir.', r.status, corpo.codigo)
  return corpo as T
}

/** Carrega e recarrega uma consulta da API. */
export function useCrm<T>(caminho: string | null, dados?: Record<string, unknown>) {
  const [estado, setEstado] = useState<{ dados: T | null; erro: string | null }>({ dados: null, erro: null })
  const [versao, setVersao] = useState(0)
  const chave = JSON.stringify(dados ?? {})
  useEffect(() => {
    if (!caminho) return
    let vivo = true
    crm<T>('GET', caminho, JSON.parse(chave)).then(d => { if (vivo) setEstado({ dados: d, erro: null }) }, (e: Error) => { if (vivo) setEstado(s => ({ dados: s.dados, erro: e.message })) })
    return () => { vivo = false }
  }, [caminho, chave, versao])
  const recarregar = useCallback(() => setVersao(v => v + 1), [])
  return { ...estado, recarregar }
}

export type Membro = { id: string; name: string }
export function useMembros(): Membro[] {
  const { memberships } = useOrganization({ memberships: { pageSize: 100 } })
  return useMemo(() => (memberships?.data ?? []).map(m => ({ id: m.publicUserData?.userId ?? '', name: [m.publicUserData?.firstName, m.publicUserData?.lastName].filter(Boolean).join(' ') || m.publicUserData?.identifier || 'Pessoa' })).filter(m => m.id), [memberships?.data])
}

type CampoApi = { id: string; entidade: Entidade; chave: string; nome: string; tipo: DefCampo['type']; opcoes?: string[]; obrigatorio?: boolean; posicao: number }
export function useCampos(entidade: Entidade) {
  const r = useCrm<{ campos: CampoApi[] }>('/campos', { entidade })
  return { campos: r.dados?.campos ?? [], recarregar: r.recarregar }
}

export const dinheiro = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
export const dataHora = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
export const data = (iso?: string | null) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00' : iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : '')
export const CICLO_ROTULO: Record<string, string> = { lead: 'Lead', oportunidade: 'Oportunidade', cliente: 'Cliente', inativo: 'Inativo' }
export const TIPO_ATIVIDADE: Record<string, string> = { tarefa: 'Tarefa', ligacao: 'Ligação', reuniao: 'Reunião', email: 'E-mail', visita: 'Visita', mensagem: 'Mensagem' }
export const ICONE_ATIVIDADE: Record<string, string> = { tarefa: '✓', ligacao: '☎', reuniao: '◷', email: '✉', visita: '⌂', mensagem: '✎' }
