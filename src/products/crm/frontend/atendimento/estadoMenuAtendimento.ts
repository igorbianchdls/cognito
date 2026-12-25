import { useSyncExternalStore } from 'react'
import type { Channel, Folder, Tag } from '../data'

// O que o menu do Otto mostra na tela de Conversas (pastas, canais, etiquetas e contagens). Quem carrega e mantém é a caixa de
// entrada (InboxView), que publica aqui; o menu (MenuAtendimento) lê. Fora da caixa de entrada fica o último estado, sem
// as ações: clicar leva de volta a ela com o filtro no endereço.

export type Contagens = { minhas: number; sem: number; todas: number; abertas: number; porCanal: Record<string, number>; porEtiqueta: Record<string, number>; porPasta: Record<string, number> }
export type Selecao = { canal: string | null; etiqueta: string | null; pasta: string | null }
export type EstadoMenu = {
  /** A caixa de entrada está na tela (as ações abaixo valem). */
  ativo: boolean
  canais: Channel[]; etiquetas: Tag[]; pastas: Folder[]; contagens: Contagens | null; selecao: Selecao
  selecionar: (s: Selecao) => void
  criarPasta: (nome: string) => Promise<Folder | null>
  alterarPasta: (id: string, mudanca: Partial<Pick<Folder, 'name' | 'color'>>) => void
  excluirPasta: (id: string) => void
}

let atual: EstadoMenu | null = null
const ouvintes = new Set<() => void>()

export function publicarMenu(estado: EstadoMenu | null) {
  atual = estado
  ouvintes.forEach(f => f())
}
export const menuAtual = () => atual
export function useMenuAtendimento() {
  return useSyncExternalStore(f => { ouvintes.add(f); return () => { ouvintes.delete(f) } }, () => atual, () => null)
}
/** O filtro no endereço da caixa de entrada (?pasta=…, ?canal=…, ?etiqueta=…). */
export const enderecoDoFiltro = (s: Selecao) =>
  '/atendimento' + (s.pasta ? `?pasta=${s.pasta}` : s.canal ? `?canal=${s.canal}` : s.etiqueta ? `?etiqueta=${s.etiqueta}` : '')
