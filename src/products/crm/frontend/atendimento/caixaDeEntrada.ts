// Regras da caixa de entrada que não dependem da tela nem do banco: os filtros da lista de conversas (os mesmos que vão
// para a consulta, conferidos aqui quando uma conversa muda em tempo real), a ordem e a junção de páginas de mensagens.
import type { Conversation, Message, Note, Prioridade } from '../data'

/** Conversas por página da lista e mensagens por página do chat. */
export const PAGINA_CONVERSAS = 50
export const PAGINA_MENSAGENS = 50

export type Situacao = 'abertas' | 'aguardando' | 'encerradas' | 'todas'
export type DeQuem = 'minhas' | 'sem' | 'todas'
export type Ordem = 'recentes' | 'antigas' | 'nao_lidas' | 'prioridade'
export type Filtros = { situacao: Situacao; deQuem: DeQuem; ordem: Ordem; canal: string | null; etiqueta: string | null; pasta: string | null; busca: string }
/** Conversa da lista, com as etiquetas do contato e as pastas (de quem está olhando) em que ela está. */
export type Linha = Conversation & { tags: string[]; folders: string[] }

/** Peso de cada prioridade, para ordenar (urgente primeiro). */
export const PESO_PRIORIDADE: Record<Prioridade, number> = { nenhuma: 0, baixa: 1, media: 2, alta: 3, urgente: 4 }

export const STATUS_DA_SITUACAO: Record<Exclude<Situacao, 'todas'>, Conversation['status']> = { abertas: 'aberta', aguardando: 'pendente', encerradas: 'fechada' }

/** A busca vai dentro de um filtro "or" do PostgREST: tira o que muda a sintaxe dele (vírgula, parênteses, aspas, curinga). */
export const limparBusca = (q: string) => q.replace(/[,()*:"\\%_]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
export const digitosDaBusca = (q: string) => q.replace(/\D/g, '')

/** A conversa entra na lista com estes filtros? (o mesmo critério da consulta ao banco) */
export function confere(c: Linha, f: Filtros, eu: string | null | undefined) {
  if (f.situacao !== 'todas' && c.status !== STATUS_DA_SITUACAO[f.situacao]) return false
  if (f.canal && c.channel_id !== f.canal) return false
  if (f.etiqueta && !c.tags.includes(f.etiqueta)) return false
  if (f.pasta && !c.folders.includes(f.pasta)) return false
  if (f.deQuem === 'minhas' && (!eu || c.assignee !== eu)) return false
  if (f.deQuem === 'sem' && c.assignee) return false
  const q = limparBusca(f.busca).toLowerCase()
  if (q) {
    const digitos = digitosDaBusca(q)
    const achou = (c.contact?.name ?? '').toLowerCase().includes(q) || (c.last_preview ?? '').toLowerCase().includes(q)
      || (!!digitos && (c.contact?.phone ?? '').includes(digitos))
    if (!achou) return false
  }
  return true
}

/**
 * Ordem da lista (a mesma do banco): data da última mensagem; em "não lidas", as com mais não lidas primeiro; em
 * "prioridade", as urgentes primeiro. Empate: id.
 */
export function comparar(ordem: Ordem) {
  return (a: Conversation, b: Conversation) => {
    if (ordem === 'nao_lidas' && a.unread !== b.unread) return b.unread - a.unread
    if (ordem === 'prioridade' && a.priority !== b.priority) return PESO_PRIORIDADE[b.priority] - PESO_PRIORIDADE[a.priority]
    const porData = ordem === 'antigas' ? a.last_message_at.localeCompare(b.last_message_at) : b.last_message_at.localeCompare(a.last_message_at)
    return porData || (ordem === 'antigas' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id))
  }
}

/**
 * Uma conversa mudou (tempo real ou ação na tela): entra, sai ou muda de lugar na lista já carregada. `nova` null quer
 * dizer que ela sumiu (apagada ou sem acesso). Conversa que passaria do fim do que já foi carregado não entra: ela aparece
 * quando a pessoa carregar mais.
 */
export function colocarConversa(lista: Linha[], id: string, nova: Linha | null, f: Filtros, eu: string | null | undefined, tudoCarregado: boolean) {
  const sem = lista.filter(c => c.id !== id)
  if (!nova || !confere(nova, f, eu)) return sem
  const ordem = comparar(f.ordem)
  const ultima = sem[sem.length - 1]
  if (!tudoCarregado && ultima && ordem(nova, ultima) > 0) return sem
  return [...sem, nova].sort(ordem)
}

/** Junta páginas carregadas sem repetir conversa (a lista pode ter mudado entre uma página e outra). */
export function juntarPaginas(antes: Linha[], pagina: Linha[], ordem: Ordem) {
  const ids = new Set(pagina.map(c => c.id))
  return [...antes.filter(c => !ids.has(c.id)), ...pagina].sort(comparar(ordem))
}

// ---- chat ----

export type Item = { at: string; message?: Message; note?: Note }

const chave = (i: Item) => (i.message ? 'm' + i.message.id : 'n' + i.note!.id)
const ordemDoChat = (a: Item, b: Item) => a.at.localeCompare(b.at) || chave(a).localeCompare(chave(b))

/** Mensagens e notas viram uma linha do tempo só, em ordem. */
export const linhaDoTempo = (mensagens: Message[], notas: Note[]): Item[] =>
  [...mensagens.map(message => ({ at: message.created_at, message })), ...notas.map(note => ({ at: note.created_at, note }))].sort(ordemDoChat)

/**
 * As mensagens mais recentes foram buscadas de novo (`recentes`, desde `desde`): o que já estava carregado antes disso
 * fica, o resto é trocado pelo que veio agora (status atualizados, mensagens novas, notas novas).
 */
export function trocarRecentes(atual: Item[], recentes: Item[], desde: string | null) {
  // Mensagens do mesmo segundo que a mais antiga da página podem ter ficado de fora dela: as que já estavam na tela ficam.
  const antigos = desde ? atual.filter(i => i.at <= desde) : []
  const novos = new Set(recentes.map(chave))
  return [...antigos.filter(i => !novos.has(chave(i))), ...recentes].sort(ordemDoChat)
}

/** Uma página de mensagens mais antigas entra no começo. */
export function juntarAnteriores(atual: Item[], anteriores: Item[]) {
  const ja = new Set(atual.map(chave))
  return [...anteriores.filter(i => !ja.has(chave(i))), ...atual].sort(ordemDoChat)
}

/** Uma mensagem chegou ou mudou (tempo real): entra no lugar dela ou troca a que já está. */
export function colocarMensagem(atual: Item[], m: Message) {
  const i = atual.findIndex(x => x.message?.id === m.id)
  if (i >= 0) { const copia = atual.slice(); copia[i] = { at: m.created_at, message: { ...atual[i].message!, ...m } }; return copia }
  return [...atual, { at: m.created_at, message: m }].sort(ordemDoChat)
}

export { chave as chaveDoItem }
