'use client'
// As telas da Clínica falam com /api/clinica. Nada do paciente fica guardado no navegador.
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export type Linha = any // eslint-disable-line @typescript-eslint/no-explicit-any
export class ErroClinica extends Error { constructor(message: string, readonly status: number, readonly codigo?: string) { super(message) } }

export async function clinica<T = Linha>(metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', caminho: string, dados?: Record<string, unknown>): Promise<T> {
  const comCorpo = metodo !== 'GET' && metodo !== 'DELETE'
  const r = await fetch(`/api/clinica/${caminho}`, { method: metodo, cache: 'no-store', ...(comCorpo ? { body: JSON.stringify(dados ?? {}), headers: { 'content-type': 'application/json' } } : {}) }).catch(() => null)
  if (!r) throw new ErroClinica('Sem conexão. Tente de novo.', 0)
  const corpo = await r.json().catch(() => ({}))
  if (!r.ok) throw new ErroClinica(corpo.erro ?? 'Não foi possível concluir.', r.status, corpo.codigo)
  return corpo as T
}
/** Carrega e recarrega uma consulta. Trocar o caminho limpa os dados do anterior (não mostra um paciente no lugar de outro). */
export function useClinica<T = Linha>(caminho: string | null) {
  const [estado, setEstado] = useState<{ caminho: string | null; dados: T | null; erro: string | null }>({ caminho: null, dados: null, erro: null })
  const [versao, setVersao] = useState(0)
  useEffect(() => {
    if (!caminho) return
    let vivo = true
    clinica<T>('GET', caminho).then(dados => { if (vivo) setEstado({ caminho, dados, erro: null }) }, (e: Error) => { if (vivo) setEstado(s => ({ caminho, dados: s.caminho === caminho ? s.dados : null, erro: e.message })) })
    return () => { vivo = false }
  }, [caminho, versao])
  const recarregar = useCallback(() => setVersao(v => v + 1), [])
  const atual = estado.caminho === caminho
  return { dados: atual ? estado.dados : null, erro: atual ? estado.erro : null, recarregar }
}

export type Opcao = { id: string; nome: string }
export type Inicio = {
  eu: { nome: string; papel: 'recepcao' | 'profissional' | 'gestor'; prontuario: boolean; profissional_id: string | null; admin: boolean; somente_leitura: boolean }
  empresa: string; fuso: string; configurada: boolean; config: { duracao_padrao_min: number; permite_encaixe: boolean }
  unidades: (Opcao & { fuso: string })[]; salas: (Opcao & { unidade_id: string })[]; profissionais: (Opcao & { cor: string; especialidade: string | null; video: boolean })[]
  procedimentos: (Opcao & { tipo: string; duracao_min: number; preco: number })[]; convenios: Opcao[]; vinculos: { profissional_id: string; procedimento_id: string; duracao_min: number | null }[]
}
export const ContextoClinica = createContext<{ inicio: Inicio; recarregar: () => void } | null>(null)
export function useInicio() {
  const c = useContext(ContextoClinica)
  if (!c) throw new Error('fora da Clínica')
  return c
}
