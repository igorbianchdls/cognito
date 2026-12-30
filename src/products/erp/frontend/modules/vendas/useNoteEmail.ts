'use client'

import { useErpPrompt } from '@/products/erp/frontend/components/ErpConfirmation'
import { NOTE_TYPE_LABEL, type SaleNote } from '@/products/erp/shared/saleNotes'
import { currency, erpJson } from './commercialUi'

/** Documento da nota (PDF ou DANFE); a NF-e simulada não tem documento. */
export function noteDocumentUrl(note: Pick<SaleNote, 'id' | 'tipo' | 'status' | 'modo'>) {
  if (!['emitida', 'cancelada'].includes(note.status)) return null
  if (note.tipo === 'nfse') return `/api/erp/notas-servico/${note.id}/pdf`
  return note.modo === 'real' ? `/api/erp/notas-produto/${note.id}/danfe` : null
}
export const canEmailNote = (note: Pick<SaleNote, 'status' | 'modo'>) => note.modo === 'real' && ['emitida', 'cancelada'].includes(note.status)

/** Pergunta o destinatário e envia a nota com o PDF e o XML. Devolve o aviso de sucesso, ou nulo se a pessoa desistir. */
export function useNoteEmail() {
  const prompt = useErpPrompt()
  return async (note: { id: string; tipo: SaleNote['tipo']; numero: string | null; valor: number | null; cliente: string; email: string; rotulo?: string }) => {
    const to = await prompt({ title: `Enviar ${note.rotulo ?? NOTE_TYPE_LABEL[note.tipo]} ${note.numero ?? ''} por e-mail`, description: 'Vão anexados o PDF e o XML da nota.', inputLabel: 'E-mail do destinatário', type: 'text',
      minimumLength: 5, maximum: 254, defaultValue: note.email, details: `${note.cliente} · ${currency(note.valor)}`, confirmLabel: 'Enviar' })
    if (!to) return null
    const result = await erpJson<{ para: string }>(`/api/erp/documentos-fiscais/${note.id}/email`, { method: 'POST', body: { para: to.trim() } })
    return `Nota enviada para ${result.para}.`
  }
}
