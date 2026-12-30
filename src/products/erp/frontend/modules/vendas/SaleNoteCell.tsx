'use client'

import { Mail } from 'lucide-react'

import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { NOTE_TYPE_LABEL, canIssue, noteStatusLabel, noteStatusTone, saleNoteSlots, type SaleNote } from '@/products/erp/shared/saleNotes'
import type { SaleRecord } from './salesWorkspaceModel'
import { canEmailNote, noteDocumentUrl } from './useNoteEmail'

/** Coluna "Nota fiscal" da lista de vendas: emitir, ver o número (abre o documento) ou o que falta resolver. */
export function SaleNoteCell({ record, canManage, onOpen, onEmail }: { record: SaleRecord; canManage: boolean; onOpen: () => void; onEmail: (note: SaleNote) => void }) {
  const slots = saleNoteSlots(record, record.notas ?? []).filter(slot => !canIssue(slot) || record.status === 'confirmada' || slot.note)
  if (!slots.length) return <span className="text-[#aaa]">—</span>
  return <div className="grid justify-items-start gap-1.5">{slots.map(({ kind, note }) => {
    if (canIssue({ kind, note })) return record.status !== 'confirmada' ? <span key={kind} className="text-[13px] text-[#777]">{note ? `${NOTE_TYPE_LABEL[note.tipo]} cancelada` : '—'}</span>
      : canManage ? <button key={kind} type="button" className="erp-linkbtn whitespace-nowrap" onClick={onOpen}>Emitir {kind === 'servico' ? 'NFS-e' : 'NF-e'}</button>
      : <span key={kind} className="text-[13px] text-[#777]">Não emitida</span>
    if (note!.status !== 'emitida') return <button key={kind} type="button" className="cursor-pointer" title={note!.erro ?? undefined} onClick={onOpen}>
      <ErpStatusBadge status={note!.status} label={noteStatusTone(note!.status) === 'danger' ? 'Falha na emissão' : `${NOTE_TYPE_LABEL[note!.tipo]}: ${noteStatusLabel(note!.status).toLocaleLowerCase('pt-BR')}`} tone={noteStatusTone(note!.status)} /></button>
    const url = noteDocumentUrl(note!), text = `${NOTE_TYPE_LABEL[note!.tipo]} ${note!.numero ?? ''}`.trim()
    return <span key={kind} className="inline-flex items-center gap-2 whitespace-nowrap">
      {url ? <a className="erp-linkbtn" href={url} target="_blank" rel="noopener noreferrer">{text}</a> : <button type="button" className="erp-linkbtn" onClick={onOpen}>{text}</button>}
      {canManage && canEmailNote(note!) ? <button type="button" className="rounded p-1 text-[#1f66c1] hover:bg-[#eef4fb]" aria-label={`Enviar ${text} por e-mail`} title="Enviar por e-mail" onClick={() => onEmail(note!)}><Mail className="size-4" /></button> : null}
    </span>
  })}</div>
}
