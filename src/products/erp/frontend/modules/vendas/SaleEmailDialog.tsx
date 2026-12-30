'use client'

// Enviar venda ou orçamento por e-mail (como no Conta Azul): abre já preenchido com o modelo de
// Configurações › Vendas; dá para trocar o destinatário e o texto antes de enviar.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { DialogActions, DialogError, Field, erpJson, errorMessage, inputClass } from './commercialUi'

type Draft = { venda: { numero: string; documento: string }; para: string | null; assunto: string; mensagem: string; anexo: string | null; email_ligado: boolean }

export function SaleEmailDialog({ saleId, onClose, onSent }: { saleId: string; onClose: () => void; onSent: (to: string) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [para, setPara] = useState('')
  const [assunto, setAssunto] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    erpJson<Draft>(`/api/erp/vendas/${saleId}/email`)
      .then(json => { if (!alive) return; setDraft(json); setPara(json.para ?? ''); setAssunto(json.assunto); setMensagem(json.mensagem) })
      .catch(err => { if (alive) setError(errorMessage(err, 'Não foi possível preparar o e-mail.')) })
    return () => { alive = false }
  }, [saleId])

  async function send() {
    setSaving(true); setError(null)
    try {
      const result = await erpJson<{ para: string }>(`/api/erp/vendas/${saleId}/email`, { method: 'POST', body: { para: para.trim(), assunto, mensagem } })
      onSent(result.para)
    } catch (err) {
      setError(errorMessage(err, 'Não foi possível enviar o e-mail.'))
    } finally { setSaving(false) }
  }

  const title = draft ? `Enviar ${draft.venda.documento} ${draft.venda.numero} por e-mail` : 'Enviar por e-mail'
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {!draft ? (error ? <DialogError error={error} /> : <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="size-4 animate-spin" /> Preparando…</p>) : (
          <div className="grid gap-4">
            {!draft.email_ligado ? (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                O envio de e-mail ainda não foi ligado no servidor. O texto já sai do modelo; o envio funciona quando o remetente estiver configurado.
              </p>
            ) : null}
            <Field label="Para"><input className={inputClass} type="email" value={para} onChange={e => setPara(e.target.value)} placeholder="cliente@empresa.com.br" /></Field>
            <Field label="Assunto"><input className={inputClass} value={assunto} onChange={e => setAssunto(e.target.value)} /></Field>
            <Field label="Mensagem"><textarea className={`${inputClass} h-56 py-2`} value={mensagem} onChange={e => setMensagem(e.target.value)} /></Field>
            <p className="text-xs text-slate-500">
              {draft.anexo ? `Vai com o PDF anexo (${draft.anexo}). ` : ''}
              O texto padrão fica em <Link className="underline" href="/configuracoes?secao=vendas">Configurações › Vendas</Link>.
            </p>
            <DialogError error={error} />
            <DialogActions onCancel={onClose} onConfirm={() => void send()} saving={saving} label="Enviar e-mail" disabled={!para.trim() || assunto.trim().length < 3 || mensagem.trim().length < 10} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
