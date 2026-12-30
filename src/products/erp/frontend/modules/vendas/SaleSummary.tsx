'use client'

// Resumo da venda em tela cheia: quem comprou, itens, total, parcelas e notas, com "Ações da venda" e "Nota fiscal" no rodapé.
// A nota é emitida daqui: a pessoa confere os dados preenchidos com a venda antes de enviar.
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronDown, FileText, Loader2, Mail, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ErpAttachments } from '@/products/erp/frontend/components/ErpAttachments'
import { ErpFormSection } from '@/products/erp/frontend/components/ErpFullForm'
import { ErpHistoryPanel } from '@/products/erp/frontend/components/ErpHistoryPanel'
import { ErpActionMenu, type ErpMenuAction } from '@/products/erp/frontend/components/ErpListControls'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { formatarDocumento } from '@/products/erp/shared/cpfCnpj'
import { NOTE_TYPE_LABEL, canIssue, noteStatusLabel, noteStatusTone, saleNoteSlots, type SaleContract, type SaleNote } from '@/products/erp/shared/saleNotes'
import { currency, dateLabel, erpJson, errorMessage } from './commercialUi'
import { SaleProductInvoiceDialog } from './SaleProductInvoiceDialog'
import { SaleServiceInvoiceDialog } from './SaleServiceInvoiceDialog'
import { SaleStatus } from './SalesTable'
import { pendingDelivery, saleActions, type SaleHandlers } from './saleActions'
import type { SaleRecord } from './salesWorkspaceModel'
import { canEmailNote, noteDocumentUrl, useNoteEmail } from './useNoteEmail'

type Item = { id: string; tipo: 'produto' | 'servico'; descricao: string; quantidade: number | string; valor_unitario: number | string; desconto: number | string; total: number | string; nome?: string }
type Installment = { id: string; numero_parcela: number; data_vencimento: string; valor: number | string; metodo_nome: string | null; conta_nome: string | null }
type Details = { sale: Record<string, unknown> & { notas: SaleNote[]; contrato: SaleContract | null; tem_produto?: boolean; tem_servico?: boolean }; items: Item[]; installments: Installment[] }

const plain = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const text = (value: unknown) => value == null || value === '' ? '—' : String(value)

/** A venda do resumo no formato da lista, para as duas telas terem as mesmas ações. */
function toRecord({ sale, items }: Details): SaleRecord {
  return { id: String(sale.id), numero: String(sale.numero ?? sale.id), cliente: String(sale.cliente_nome ?? ''), cliente_email: String(sale.cliente_email ?? ''), descricao: items[0]?.descricao ?? '', categoria: String(sale.categoria_nome ?? ''),
    data: String(sale.data_venda ?? '').slice(0, 10), total: Number(sale.total ?? 0), status: String(sale.status ?? ''), atendimento_status: String(sale.atendimento_status ?? ''), fiscal_status: String(sale.fiscal_status ?? ''),
    situacao: String(sale.situacao ?? ''), tipo_documento: String(sale.tipo_documento ?? 'venda'), origem: String(sale.origem ?? 'manual'), versao: Number(sale.versao ?? 1), tem_devolucao: sale.tem_devolucao === true,
    tem_produto: sale.tem_produto, tem_servico: sale.tem_servico, notas: sale.notas, contrato: sale.contrato }
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[13px] font-semibold text-[#3d434a]">{label}</dt><dd className="mt-1.5 text-[14px] text-[#1f2328] [overflow-wrap:anywhere]">{children}</dd></div>
}

export function SaleSummary({ saleId, revision, canManage, handlers, onClose, onChanged, onCheckFiscal, notice, error: outsideError }: {
  saleId: string; /** Muda quando a venda foi alterada fora do resumo (ações, devolução, entrega). */ revision: number; canManage: boolean; handlers: SaleHandlers
  onClose: () => void; onChanged: () => void; onCheckFiscal: (record: SaleRecord) => void; notice?: string | null; error?: string | null
}) {
  const [details, setDetails] = useState<Details | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [invoice, setInvoice] = useState<'produto' | 'servico' | null>(null)
  const emailNote = useNoteEmail()

  const load = useCallback(async () => {
    try { setDetails(await erpJson<Details>(`/api/erp/vendas/${saleId}`)); setError(null) }
    catch (cause) { setError(errorMessage(cause, 'Não foi possível carregar a venda.')) }
  }, [saleId])
  useEffect(() => {
    let alive = true
    erpJson<Details>(`/api/erp/vendas/${saleId}`).then(body => { if (alive) { setDetails(body); setError(null) } }, cause => { if (alive) setError(errorMessage(cause, 'Não foi possível carregar a venda.')) })
    return () => { alive = false }
  }, [saleId, revision])

  const record = useMemo(() => details ? toRecord(details) : null, [details])
  const slots = record ? saleNoteSlots(record, record.notas ?? []) : []
  const confirmed = record?.status === 'confirmada'

  async function email(note: SaleNote) {
    if (!record) return
    setError(null); setMessage(null)
    try { const sent = await emailNote({ ...note, valor: note.valor ?? null, cliente: record.cliente, email: record.cliente_email ?? '' }); if (sent) setMessage(sent) }
    catch (cause) { setError(errorMessage(cause, 'Não foi possível enviar o e-mail.')) }
  }

  const noteActions: ErpMenuAction[] = record ? [
    ...slots.flatMap(slot => {
      const open = () => { setMessage(null); setInvoice(slot.kind) }
      if (canIssue(slot)) return confirmed && canManage ? [{ label: slot.kind === 'servico' ? 'Emitir NFS-e (serviços)' : 'Emitir NF-e ou NFC-e (produtos)', onClick: open }] : []
      const note = slot.note!, name = NOTE_TYPE_LABEL[note.tipo], url = noteDocumentUrl(note)
      if (note.status !== 'emitida') return [{ label: noteStatusTone(note.status) === 'danger' ? `Corrigir e emitir ${name}` : note.status === 'rascunho' ? `Conferir e emitir ${name}` : `Acompanhar ${name}`, onClick: open }]
      return [{ label: `Ver ${name} ${note.numero ?? ''}`.trim(), onClick: open },
        ...(url ? [{ label: `Baixar PDF da ${name}`, onClick: () => { window.open(url, '_blank', 'noopener') } }] : []),
        ...(canManage && canEmailNote(note) ? [{ label: `Enviar ${name} por e-mail`, onClick: () => void email(note) }] : [])]
    }),
    ...(record.status !== 'cancelada' && slots.some(canIssue) ? [{ label: 'Conferir dados fiscais', onClick: () => onCheckFiscal(record) }] : []),
  ] : []
  const actions = record ? saleActions(record, handlers, canManage, 'resumo').filter(Boolean) as ErpMenuAction[] : []

  const items = details?.items ?? []
  const gross = items.reduce((sum, item) => sum + Math.round(Number(item.quantidade) * Number(item.valor_unitario) * 100) / 100, 0)
  const freight = Number(details?.sale.frete ?? 0), total = record?.total ?? 0
  const discount = Math.max(0, Math.round((gross + freight - total) * 100) / 100)
  const count = (kind: Item['tipo']) => items.filter(item => item.tipo === kind).length
  const counted = [count('produto') && `Produtos: ${count('produto')}`, count('servico') && `Serviços: ${count('servico')}`].filter(Boolean).join(' · ')

  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) onClose() }}><DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
    <DialogPrimitive.Content aria-describedby={undefined} className="erp-fullform fixed inset-0 z-50 flex flex-col bg-[#f1f4f8] outline-none" onInteractOutside={event => event.preventDefault()}>
      <header className="flex items-center gap-4 border-b border-[#dfe3e8] bg-white px-5 py-4 md:px-8">
        <DialogPrimitive.Title className="min-w-0 truncate text-[22px] font-semibold text-[#1f2328]">Resumo da venda {record?.numero ?? ''}</DialogPrimitive.Title>
        <DialogPrimitive.Close type="button" aria-label="Fechar" className="ml-auto rounded p-1 text-[#1f66c1] hover:bg-[#f1f4f8]"><X className="size-5" /></DialogPrimitive.Close>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-8 md:py-5"><div className="mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] gap-4">
        {message || notice ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-[14px] text-emerald-800">{message ?? notice}</p> : null}
        {error || outsideError ? <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700">{error ?? outsideError}</p> : null}
        {!details || !record ? error ? null : <div className="py-24 text-center text-[#5f6670]"><Loader2 className="mx-auto size-6 animate-spin" /></div> : <>
          <ErpFormSection title="Informações da venda">
            <dl className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
              <Info label="Cliente">{record.cliente}{details.sale.cliente_documento ? <span className="block text-[13px] text-[#5f6670]">{formatarDocumento(details.sale.cliente_documento)}</span> : null}</Info>
              <Info label="Data da venda">{dateLabel(details.sale.data_venda)}</Info>
              <Info label="Vendedor responsável">{text(details.sale.vendedor_nome)}</Info>
              <Info label="Situação da venda"><span className="block max-w-[180px]"><SaleStatus record={record} /></span>{pendingDelivery(record) ? <span className="mt-1 block text-[12px] text-[#8a6418]">{record.atendimento_status === 'parcial' ? 'Entrega parcial' : 'Entrega pendente'}</span> : null}</Info>
              {record.categoria ? <Info label="Categoria financeira">{record.categoria}</Info> : null}
              {details.sale.centro_custo_nome ? <Info label="Centro de custo">{String(details.sale.centro_custo_nome)}</Info> : null}
              {details.sale.data_competencia && String(details.sale.data_competencia).slice(0, 10) !== record.data ? <Info label="Competência">{dateLabel(details.sale.data_competencia)}</Info> : null}
            </dl>
            <div className="mt-6 overflow-x-auto"><table className="w-full min-w-[720px] text-[14px]">
              <thead><tr className="bg-[#edf3f6] text-left text-[13px] text-[#3d434a]"><th className="px-4 py-3 font-semibold">Produto/Serviço</th><th className="px-4 py-3 font-semibold">Tipo</th><th className="px-4 py-3 font-semibold">Detalhes</th>
                <th className="px-4 py-3 text-right font-semibold">Quantidade</th><th className="px-4 py-3 text-right font-semibold">Valor unitário R$</th><th className="px-4 py-3 text-right font-semibold">Subtotal R$</th></tr></thead>
              <tbody>{items.map(item => { const name = item.nome && item.descricao.startsWith(item.nome) ? item.nome : item.descricao, detail = item.descricao.slice(name.length).replace(/^\s*-\s*/, '')
                return <tr key={item.id} className="border-b border-[#eef0f3]"><td className="px-4 py-3">{name}</td><td className="px-4 py-3">{item.tipo === 'servico' ? 'Serviço' : 'Produto'}</td><td className="px-4 py-3 text-[#5f6670]">{detail || '—'}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{Number(item.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}</td><td className="px-4 py-3 text-right tabular-nums">{plain(Number(item.valor_unitario))}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{plain(Number(item.total))}{Number(item.desconto) > 0 ? <span className="block text-[12px] text-[#5f6670]">desconto {plain(Number(item.desconto))}</span> : null}</td></tr> })}</tbody>
            </table></div>
            <div className="mt-5 flex flex-wrap justify-between gap-4 rounded-md border border-[#e0e5ea] px-5 py-4">
              <div><p className="text-[17px] font-semibold text-[#1f2328]">Total da venda</p><p className="mt-1 text-[13px] text-[#5f6670]">{counted}</p></div>
              <dl className="grid grid-cols-[auto_auto] items-baseline gap-x-8 gap-y-2 text-right text-[14px] tabular-nums">
                <dt className="text-[#3d434a]">Total líquido (R$)</dt><dd className="text-[18px] font-semibold text-[#1a8a3c]">{plain(total)}</dd>
                <dt className="text-[#5f6670]">Total bruto (R$)</dt><dd className="font-semibold">{plain(gross)}</dd>
                {freight ? <><dt className="text-[#5f6670]">Frete (R$)</dt><dd className="font-semibold">{plain(freight)}</dd></> : null}
                <dt className="text-[#5f6670]">Desconto (R$)</dt><dd className="font-semibold">{plain(discount)}</dd>
              </dl>
            </div>
          </ErpFormSection>
          {slots.some(slot => slot.note) ? <ErpFormSection title={slots.length > 1 ? 'Notas fiscais' : 'Nota fiscal'}>
            <ul className="grid gap-3">{slots.filter(slot => slot.note).map(({ kind, note }) => <li key={kind} className="flex flex-wrap items-center gap-3 text-[14px]">
              <strong className="font-semibold">{NOTE_TYPE_LABEL[note!.tipo]} {note!.numero ?? ''}</strong><ErpStatusBadge status={note!.status} label={noteStatusLabel(note!.status)} tone={noteStatusTone(note!.status)} />
              <span className="text-[#5f6670]">{currency(note!.valor)}{note!.modo === 'simulacao' ? ' · simulada, sem validade fiscal' : ''}</span>
              {noteDocumentUrl(note!) ? <a className="erp-linkbtn inline-flex items-center gap-1" href={noteDocumentUrl(note!)!} target="_blank" rel="noopener noreferrer"><FileText className="size-4" />Abrir PDF</a> : null}
              {canManage && canEmailNote(note!) ? <button type="button" className="erp-linkbtn inline-flex items-center gap-1" onClick={() => void email(note!)}><Mail className="size-4" />Enviar por e-mail</button> : null}
              {noteStatusTone(note!.status) === 'danger' && note!.erro ? <p className="w-full text-[13px] text-[#b3382f]">{note!.erro}</p> : null}
            </li>)}</ul>
          </ErpFormSection> : null}
          {details.installments.length ? <ErpFormSection title="Parcelas"><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-[14px]">
            <thead><tr className="bg-[#edf3f6] text-left text-[13px] text-[#3d434a]"><th className="px-4 py-3 font-semibold">Parcela</th><th className="px-4 py-3 font-semibold">Vencimento</th><th className="px-4 py-3 font-semibold">Forma de pagamento</th><th className="px-4 py-3 font-semibold">Conta</th><th className="px-4 py-3 text-right font-semibold">Valor R$</th></tr></thead>
            <tbody>{details.installments.map(row => <tr key={row.id} className="border-b border-[#eef0f3]"><td className="px-4 py-3">{row.numero_parcela}/{details.installments.length}</td><td className="px-4 py-3">{dateLabel(row.data_vencimento)}</td><td className="px-4 py-3">{text(row.metodo_nome)}</td><td className="px-4 py-3">{text(row.conta_nome)}</td><td className="px-4 py-3 text-right tabular-nums">{plain(Number(row.valor))}</td></tr>)}</tbody>
          </table></div></ErpFormSection> : null}
          {details.sale.observacoes || details.sale.observacoes_pagamento ? <ErpFormSection title="Observações"><dl className="grid gap-4">
            {details.sale.observacoes ? <Info label="Observações complementares"><span className="whitespace-pre-wrap">{String(details.sale.observacoes)}</span></Info> : null}
            {details.sale.observacoes_pagamento ? <Info label="Observações de pagamento"><span className="whitespace-pre-wrap">{String(details.sale.observacoes_pagamento)}</span></Info> : null}
          </dl></ErpFormSection> : null}
          <ErpFormSection title="Anexos e histórico" collapsible defaultOpen={false}><div className="grid gap-6"><ErpAttachments documento="venda" registroId={record.id} canManage={canManage} /><ErpHistoryPanel kind="vendas" id={record.id} /></div></ErpFormSection>
        </>}
      </div></div>
      <footer className="flex items-center gap-3 border-t border-[#dfe3e8] bg-white px-5 py-3 md:px-8">
        <button type="button" className="erp-fullform-cancel" onClick={onClose}>Voltar</button>
        <div className="ml-auto flex gap-3">
          {actions.length ? <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="erp-fullform-cancel inline-flex items-center gap-2">Ações da venda<ChevronDown className="size-4" /></button></DropdownMenuTrigger><ErpActionMenu items={actions} side="top" /></DropdownMenu> : null}
          {noteActions.length ? <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="erp-fullform-save">Nota fiscal<ChevronDown className="size-4" /></button></DropdownMenuTrigger><ErpActionMenu items={noteActions} side="top" /></DropdownMenu> : null}
        </div>
      </footer>
      {record ? <SaleProductInvoiceDialog sale={invoice === 'produto' ? record : null} initialModel={record.notas?.some(note => note.tipo === 'nfce' && note.status !== 'cancelada') ? 65 : 55} canManage={canManage} onClose={() => setInvoice(null)} onChanged={() => { void load(); onChanged() }} /> : null}
      {record && invoice === 'servico' ? <SaleServiceInvoiceDialog sale={record} note={slots.find(slot => slot.kind === 'servico' && !canIssue(slot))?.note ?? null} canManage={canManage} onClose={() => setInvoice(null)} onChanged={() => { void load(); onChanged() }} /> : null}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal></DialogPrimitive.Root>
}
