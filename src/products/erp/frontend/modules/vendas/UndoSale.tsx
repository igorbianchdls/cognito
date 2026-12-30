'use client'

import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { DialogActions, DialogError, Field, currency, dateLabel, erpJson, errorMessage, inputClass } from './commercialUi'

type Sale = { id: string; numero: string; cliente: string; total: number; versao?: number }
type Pending = { estornos: { id: string; data: string; valor: number; forma: string | null; conta: string; venda: string | null; cliente: string | null }[]; vendas: { id: string; numero: string; total: number; cliente: string; desfazer_motivo: string | null }[] }
const undo = (sale: { id: string; versao?: number }, motivo: string) => erpJson<{ mensagem: string }>(`/api/erp/vendas/${sale.id}/desfazer`, { method: 'POST', body: { motivo, ...(sale.versao ? { versao: sale.versao } : {}) } }).then(result => result.mensagem)

/** Desfazer a venda inteira (VD-58 a VD-62), de produto ou de serviço, com ou sem PDV. */
export function UndoSaleDialog({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState(''), [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function run() {
    setSaving(true); setError(null)
    try { onDone(`Venda ${sale.numero}: ${await undo(sale, reason.trim())}`) } catch (undoError) { setError(errorMessage(undoError, 'Não foi possível desfazer a venda.')); setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Desfazer a venda {sale.numero}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-1 text-sm"><p className="text-gray-600">{sale.cliente} · {currency(sale.total)}</p>
      <p>O Otto faz nesta ordem: cancela as notas, estorna os recebimentos, devolve os produtos ao estoque e cancela a venda. Se a nota não puder mais ser cancelada, nada muda.</p>
      <p className="text-gray-600">Cartão, Pix e transferência você devolve na maquininha ou no banco. O estorno fica na lista até você confirmar.</p>
      <Field label="Motivo (mínimo 15 caracteres; vai para o governo se houver nota)"><input autoFocus className={inputClass} maxLength={255} value={reason} onChange={event => setReason(event.target.value)} /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void run()} saving={saving} label="Desfazer a venda" disabled={reason.trim().length < 15} />
  </DialogContent></Dialog>
}

/** O que ficou por concluir: vendas com o desfazer pela metade e dinheiro a devolver fora do Otto. */
export function PendingUndoNotice({ onChanged }: { onChanged: () => void }) {
  const access = useErpAccess(), [data, setData] = useState<Pending | null>(null), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    erpJson<Pending>('/api/erp/vendas/estornos').then(result => { if (active) setData(result) }).catch(() => undefined)
    return () => { active = false }
  }, [version])
  const refunds = data?.estornos ?? [], sales = data?.vendas ?? []
  async function run(action: () => Promise<string>) {
    setBusy(true); setError(null); setMessage(null)
    try { setMessage(await action()); setVersion(value => value + 1) } catch (runError) { setError(errorMessage(runError, 'Não foi possível concluir.')) } finally { setBusy(false) }
  }
  if (!refunds.length && !sales.length && !open) return null
  return <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 md:mx-8 lg:mx-10"><span className="flex-1">{[refunds.length && `${refunds.length} estorno(s) a fazer na maquininha ou no banco`, sales.length && `${sales.length} venda(s) com o desfazer pela metade`].filter(Boolean).join(' e ') || 'Tudo resolvido'}.</span>
    <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Resolver</Button>
    {open ? <Dialog open onOpenChange={next => { if (!next) { setOpen(false); if (message) onChanged() } }}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Estornos e vendas a concluir</DialogTitle></DialogHeader>
      <div className="grid gap-3 text-sm">{sales.map(sale => <div key={sale.id} className="flex items-center gap-3 rounded-md border p-3"><span className="flex-1"><strong>Venda {sale.numero}</strong> · {sale.cliente} · {currency(sale.total)}<span className="block text-gray-500">O cancelamento da nota não terminou.</span></span>
        {access.can('erp.vendas.gerenciar') ? <Button size="sm" disabled={busy} onClick={() => void run(() => undo(sale, (sale.desfazer_motivo ?? '').length >= 15 ? sale.desfazer_motivo! : 'Continuar o desfazer já pedido'))}>Continuar</Button> : null}</div>)}
        {refunds.map(refund => <div key={refund.id} className="flex items-center gap-3 rounded-md border p-3"><span className="flex-1"><strong>{currency(refund.valor)}</strong>{refund.forma ? ` em ${refund.forma}` : ''} · {refund.cliente ?? 'Cliente'}<span className="block text-gray-500">Venda {refund.venda} · {dateLabel(refund.data)} · {refund.conta}</span></span>
          {access.can('erp.financeiro.estornar') ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await erpJson(`/api/erp/vendas/estornos/${refund.id}`, { method: 'POST' }); return 'Estorno confirmado.' })}>Já devolvi</Button> : null}</div>)}
        {!refunds.length && !sales.length ? <p className="text-gray-500">Nada pendente.</p> : null}{message ? <p role="status" className="text-emerald-700">{message}</p> : null}<DialogError error={error} /></div>
    </DialogContent></Dialog> : null}</div>
}
