// A nota fiscal de cada venda, para a lista, o resumo e o servidor: a venda pede uma nota por tipo de item (NF-e ou NFC-e
// para produtos, NFS-e para serviços) e a venda mista pede as duas.
export type SaleNote = {
  id: string; tipo: 'nfse' | 'nfe' | 'nfce'; status: string; numero: string | null; modo: 'real' | 'simulacao'
  erro: string | null; valor?: number; emitida_em?: string | null; ambiente?: string | null
}
export type SaleItemKinds = { tem_produto?: boolean; tem_servico?: boolean }
export type SaleNoteSlot = { kind: 'produto' | 'servico'; note: SaleNote | null }

const FINAL = ['cancelada', 'denegada']
/** As notas que contam para a venda no ambiente atual da empresa: em produção, a de teste e a simulada não contam; em
 * homologação, ficam de fora o rascunho e a recusada de produção, que não podem mais ser enviados. */
export const notesInEnvironment = (notes: readonly SaleNote[], environment: string | null) => !environment ? [...notes] : notes.filter(note =>
  environment === 'producao' ? note.modo === 'real' && note.ambiente !== 'homologacao' : note.modo !== 'real' || note.ambiente !== 'producao' || !['rascunho', 'falha'].includes(note.status))
export const isServiceNote = (note: Pick<SaleNote, 'tipo'>) => note.tipo === 'nfse'

/** A nota que vale para um tipo de item: a que não foi cancelada; se todas foram, a mais recente. As notas vêm da mais nova para a mais antiga. */
export function currentNote(notes: readonly SaleNote[], kind: 'produto' | 'servico'): SaleNote | null {
  const own = notes.filter(note => isServiceNote(note) === (kind === 'servico'))
  return own.find(note => note.status === 'emitida') ?? own.find(note => !FINAL.includes(note.status)) ?? own[0] ?? null
}

export function saleNoteSlots(kinds: SaleItemKinds, notes: readonly SaleNote[]): SaleNoteSlot[] {
  return (['produto', 'servico'] as const)
    .filter(kind => (kind === 'produto' ? kinds.tem_produto : kinds.tem_servico) || currentNote(notes, kind))
    .map(kind => ({ kind, note: currentNote(notes, kind) }))
}

/** Dá para emitir: ainda não há nota, ou a que havia foi cancelada. */
export const canIssue = (slot: SaleNoteSlot) => !slot.note || FINAL.includes(slot.note.status)

export const NOTE_TYPE_LABEL = { nfse: 'NFS-e', nfe: 'NF-e', nfce: 'NFC-e' } as const
export const NOTE_STATUS_LABEL: Record<string, string> = {
  rascunho: 'Rascunho', aguardando_retorno: 'Em transmissão', processando: 'Em transmissão', enviando: 'Em transmissão',
  emitida: 'Emitida', falha: 'Com falha', rejeitada: 'Com falha', cancelada: 'Cancelada', denegada: 'Denegada',
}
export const noteStatusLabel = (status: string) => NOTE_STATUS_LABEL[status] ?? status.replaceAll('_', ' ')
export const noteStatusTone = (status: string): 'success' | 'warning' | 'danger' | 'default' =>
  status === 'emitida' ? 'success' : ['falha', 'rejeitada', 'denegada'].includes(status) ? 'danger' : status === 'cancelada' ? 'default' : 'warning'

/** Situação da nota na venda (coluna `fiscal_status`). */
export const SALE_FISCAL_STATUS: Record<string, string> = { rascunho: 'pronta_emissao', aguardando_retorno: 'processando', emitida: 'emitida', falha: 'falha', cancelada: 'cancelada' }

/** Na venda só de serviços, a situação vem da NFS-e; nas outras, vale a gravada pela nota de produto. */
export function saleFiscalStatus(stored: string, kinds: SaleItemKinds, notes: readonly SaleNote[]) {
  if (kinds.tem_produto || !kinds.tem_servico) return stored
  const note = currentNote(notes, 'servico')
  return note ? SALE_FISCAL_STATUS[note.status] ?? stored : stored
}

/** "Contrato 2 de 12" na venda gerada por contrato; sem data de fim, "Contrato 3 de indeterm.". */
export type SaleContract = { id: string; numero: string; ciclo: number; ciclos: number | null }
export const contractLabel = (contract: SaleContract) => `Contrato ${contract.ciclo} de ${contract.ciclos ?? 'indeterm.'}`

/**
 * Desconto dado na venda inteira: quanto falta tirar dos itens para chegar ao total (sem o frete). Vale para as duas notas da
 * venda mista: cada uma leva a parte dos seus itens, e as duas somam o total da venda.
 */
export function saleHeaderDiscount(items: ReadonlyArray<{ quantidade: number; valor_unitario: number; desconto: number }>, total: number, freight: number) {
  const cents = items.reduce((sum, item) => sum + Math.round(item.quantidade * item.valor_unitario * 100 + 1e-6) - Math.round(item.desconto * 100), 0)
  return Math.max(0, cents - Math.round((total - freight) * 100)) / 100
}
