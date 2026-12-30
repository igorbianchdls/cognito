'use client'

// NFS-e da venda: abre preenchida com o cliente, os serviços e os impostos da empresa; a pessoa confere e emite.
// Rascunho e nota recusada abrem aqui de novo, para corrigir e emitir. Cancelar e consultar ficam na tela da nota.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ErpFormField, ErpFormGrid, ErpMoneyInput } from '@/products/erp/frontend/components/ErpFullForm'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpRequestError } from '@/products/erp/frontend/services/erpProfessionalClient'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'
import { noteStatusLabel, noteStatusTone, type SaleNote } from '@/products/erp/shared/saleNotes'
import { SIMULATION_NOTICE, serviceInvoiceInputSchema, serviceInvoiceTotals, type ServiceInvoiceInput } from '@/products/erp/shared/serviceInvoiceContracts'
import { currency, erpJson, errorMessage } from './commercialUi'

type Issue = { campo: string; mensagem: string }
type Note = { id: string; numero: string; status: string; versao: number; modo_operacao?: string; ambiente?: string; envio_incerto?: boolean; erro_mensagem?: string | null; resposta_provedor?: { erros?: Issue[] } | null }
type Suggestion = { venda: { id: number; data: string; cliente: { id: number; nome: string; documento: string }; itens: ServiceInvoiceInput['itens'] }; regime_tributario: string | null; modo_operacao: 'real' | 'simulacao'; ambiente: string
  municipio: { codigo: string; nome: string; uf: string; origem: string } | null; aliquota_iss: number | null; avisos: string[] }

const FEDERAL = [['irrf', 'IRRF'], ['inss', 'INSS'], ['pis', 'PIS'], ['cofins', 'COFINS'], ['csll', 'CSLL']] as const
const issuesOf = (error: unknown) => error instanceof ErpRequestError && Array.isArray((error.details as { campos?: unknown })?.campos) ? (error.details as { campos: Issue[] }).campos : []

export function SaleServiceInvoiceDialog({ sale, note, canManage, onClose, onChanged }: {
  sale: { id: string; numero: string; cliente: string }; note: SaleNote | null; canManage: boolean; onClose: () => void; onChanged: () => void
}) {
  const [info, setInfo] = useState<Suggestion | null>(null)
  const [form, setForm] = useState<ServiceInvoiceInput | null>(null)
  const [current, setCurrent] = useState<Note | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<Issue[]>([])
  const [message, setMessage] = useState('')
  // A mesma tentativa repetida leva a mesma chave: um clique a mais não cria outra nota.
  const pending = useRef<{ payload: string; key: string } | null>(null)
  const opening = useRef(note?.id ?? null)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const existing = opening.current ? await erpJson<{ record: Note; input: ServiceInvoiceInput }>(`/api/erp/notas-servico/${opening.current}`) : null
        const suggestion = await erpJson<Suggestion>(`/api/erp/notas-servico/sugestao?venda_id=${sale.id}`)
        if (!alive) return
        setInfo(suggestion); setCurrent(existing?.record ?? null)
        const today = erpClientToday()
        setForm(existing ? { ...existing.input, retencoes_federais: existing.input.retencoes_federais ?? {} } : {
          cliente_id: suggestion.venda.cliente.id, venda_id: suggestion.venda.id, data_competencia: suggestion.venda.data <= today ? suggestion.venda.data : today, codigo_municipio_prestacao: suggestion.municipio?.codigo ?? '',
          modelo_emissao: 'nfse_nacional', itens: suggestion.venda.itens, aliquota_iss: suggestion.aliquota_iss ?? 0, iss_retido: false, retencoes_federais: {}, observacoes: '' })
      } catch (cause) { if (alive) setError(errorMessage(cause, 'Não foi possível preparar a nota.')) }
    })()
    return () => { alive = false }
  }, [sale.id])

  const mei = info?.regime_tributario === 'mei'
  const real = (current?.modo_operacao ?? info?.modo_operacao) === 'real'
  const production = (current?.ambiente ?? info?.ambiente) === 'producao'
  const editable = canManage && (!current || (['rascunho', 'falha'].includes(current.status) && !current.envio_incerto))
  let totals: ReturnType<typeof serviceInvoiceTotals> | null = null
  try { if (form) totals = serviceInvoiceTotals(mei ? { ...form, aliquota_iss: 0, iss_retido: false } : form) } catch { /* falta preencher */ }
  const change = <K extends keyof ServiceInvoiceInput>(key: K, value: ServiceInvoiceInput[K]) => setForm(value0 => value0 && ({ ...value0, [key]: value }))

  async function send(url: string, method: string, body: Record<string, unknown>) {
    const payload = JSON.stringify({ url, method, body })
    if (pending.current?.payload !== payload) pending.current = { payload, key: crypto.randomUUID() }
    return (await erpJson<{ record: Note }>(url, { method, body: { ...body, chave_operacao: pending.current.key } })).record
  }
  async function issue() {
    if (!form || busy) return
    const parsed = serviceInvoiceInputSchema.safeParse(form)
    if (!parsed.success) { setError(!/^\d{7}$/.test(form.codigo_municipio_prestacao) ? 'Informe o local da prestação: complete o endereço do cliente ou o município da empresa.' : 'Confira a competência e os serviços (descrição, quantidade e valor).'); return }
    setBusy(true); setError(''); setIssues([]); setMessage('')
    try {
      const saved = current && (real === false && current.status === 'falha') ? current
        : await send(current ? `/api/erp/notas-servico/${current.id}` : '/api/erp/notas-servico', current ? 'PATCH' : 'POST', { dados: parsed.data, ...(current ? { versao: current.versao } : {}) })
      setCurrent(saved)
      const result = await send(`/api/erp/notas-servico/${saved.id}/${saved.modo_operacao === 'real' ? 'emitir' : 'simular'}`, 'POST', { versao: saved.versao, ...(saved.modo_operacao === 'real' ? {} : { cenario: 'sucesso' }) })
      setCurrent(result); pending.current = null
      if (result.status === 'falha' && (result.resposta_provedor?.erros?.length ?? 0) > 1) setIssues(result.resposta_provedor!.erros!)
      setMessage(result.status === 'emitida' ? `NFS-e ${result.numero} emitida${result.modo_operacao === 'real' ? '' : ' na simulação, sem validade fiscal'}.` : result.status === 'falha' ? '' : 'Nota enviada à prefeitura. O resultado chega em instantes e aparece na venda.')
      if (result.status === 'falha') setError(result.erro_mensagem || 'A prefeitura recusou a nota. Corrija os dados e emita de novo.')
    } catch (cause) { setError(errorMessage(cause, 'Não foi possível emitir a nota.')); setIssues(issuesOf(cause)) }
    finally { setBusy(false); onChanged() }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}><DialogContent className="erp-fullform max-h-[92vh] max-w-3xl overflow-y-auto">
    <DialogHeader><DialogTitle>NFS-e da venda {sale.numero}</DialogTitle></DialogHeader>
    {!form ? error ? null : <div className="py-14 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></div> : <>
      {current && !['rascunho'].includes(current.status) ? <p className="flex items-center gap-2 text-[14px]"><strong>{current.status === 'emitida' || current.status === 'cancelada' ? `NFS-e ${current.numero}` : 'NFS-e'}</strong><ErpStatusBadge status={current.status} label={noteStatusLabel(current.status)} tone={noteStatusTone(current.status)} /></p> : null}
      {info ? <p className={`rounded-md border px-3 py-2 text-[13px] ${!real ? 'border-amber-200 bg-amber-50 text-amber-900' : production ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>
        {!real ? `${SIMULATION_NOTICE}. Para emitir de verdade, ligue a emissão em Configurações › Notas fiscais.` : production ? 'Emissão real: depois de emitida, a nota tem validade fiscal.' : 'Homologação: nota de teste, sem validade fiscal.'}</p> : null}
      {editable && info?.avisos.length ? <ul className="grid gap-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{info.avisos.map(item => <li key={item}>{item}</li>)}</ul> : null}
      <fieldset disabled={!editable || busy} className="grid gap-4">
        <ErpFormGrid cols={3}>
          <ErpFormField label="Cliente"><p className="pt-2 text-[14px] font-medium">{sale.cliente}</p></ErpFormField>
          <ErpFormField label="Competência" required><input type="date" className="erp-field" value={form.data_competencia} onChange={event => change('data_competencia', event.target.value)} /></ErpFormField>
          {info?.municipio && info.municipio.codigo === form.codigo_municipio_prestacao
            ? <ErpFormField label="Local da prestação"><p className="pt-2 text-[14px]">{info.municipio.nome || 'Município'}{info.municipio.uf ? `/${info.municipio.uf}` : ''} <button type="button" className="erp-linkbtn ml-1 text-[13px]" onClick={() => change('codigo_municipio_prestacao', '')}>Alterar</button></p></ErpFormField>
            : <ErpFormField label="Código IBGE do local da prestação" required><input className="erp-field" inputMode="numeric" maxLength={7} placeholder="7 dígitos" value={form.codigo_municipio_prestacao} onChange={event => change('codigo_municipio_prestacao', event.target.value.replace(/\D/g, ''))} /></ErpFormField>}
          {mei ? <p className="text-[13px] text-[#5f6670] md:col-span-3">MEI: a nota não destaca ISS. O imposto já está no DAS mensal.</p> : <>
            <ErpFormField label="Alíquota de ISS (%)"><ErpMoneyInput className="erp-field text-right" value={form.aliquota_iss} onValue={value => change('aliquota_iss', Number(value))} /></ErpFormField>
            <label className="flex items-center gap-2 self-end pb-2.5 text-[14px] md:col-span-2"><input type="checkbox" checked={form.iss_retido} onChange={event => change('iss_retido', event.target.checked)} />ISS retido pelo cliente (só empresa)</label></>}
        </ErpFormGrid>
        <div className="grid gap-3"><p className="text-[14px] font-semibold">Serviços da venda</p>{form.itens.map((item, index) => <div key={index} className="grid items-end gap-3 rounded-md border border-[#e6e9ee] p-3 sm:grid-cols-[1fr_auto]">
          <ErpFormField label="Descrição do serviço"><input className="erp-field" maxLength={1000} value={item.descricao} onChange={event => change('itens', form.itens.map((row, i) => i === index ? { ...row, descricao: event.target.value } : row))} /></ErpFormField>
          <p className="pb-2 text-right text-[14px] tabular-nums">{Number(item.quantidade).toLocaleString('pt-BR')} × {currency(item.valor_unitario)}{item.desconto ? ` − ${currency(item.desconto)}` : ''}</p></div>)}</div>
        <details className="rounded-md border border-[#e6e9ee] px-3 py-2"><summary className="cursor-pointer text-[14px] font-medium">Retenções federais (cliente empresa)</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">{FEDERAL.map(([key, label]) => <ErpFormField key={key} label={`${label} (%)`}><ErpMoneyInput className="erp-field text-right" value={form.retencoes_federais?.[key] ?? ''} onValue={value => change('retencoes_federais', { ...form.retencoes_federais, [key]: value ? Number(value) : undefined })} /></ErpFormField>)}</div></details>
        <ErpFormField label="Observações"><textarea className="erp-field" maxLength={2000} value={form.observacoes} onChange={event => change('observacoes', event.target.value)} /></ErpFormField>
      </fieldset>
      {totals ? <dl className="grid grid-cols-2 gap-3 rounded-md bg-[#f1f4f8] px-4 py-3 text-[13px] sm:grid-cols-4">{[['Total', currency(totals.total)], ['ISS', mei ? 'No DAS' : currency(totals.valor_iss)], ['Retido', currency(totals.retencao_iss + totals.retencao_federal)], ['Líquido a receber', currency(totals.valor_liquido)]].map(([label, value]) => <div key={label}><dt className="text-[#5f6670]">{label}</dt><dd className="text-[15px] font-semibold tabular-nums">{value}</dd></div>)}</dl> : null}
    </>}
    {message ? <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[14px] text-emerald-900">{message}</p> : null}
    {error ? <p role="alert" className="text-[14px] text-rose-700">{error}</p> : null}
    {issues.length ? <ul className="list-disc rounded-md border border-rose-200 bg-rose-50 py-2 pl-8 pr-3 text-[13px] text-rose-800">{issues.map((item, index) => <li key={index}>{item.mensagem}</li>)}</ul> : null}
    <div className="flex flex-wrap items-center justify-end gap-3">
      {current ? <Link className="erp-linkbtn mr-auto text-[14px]" href={`/erp/vendas/notas-fiscais?nota_id=${current.id}`}>Abrir a nota completa</Link> : null}
      <Button variant="outline" disabled={busy} onClick={onClose}>{current?.status === 'emitida' ? 'Fechar' : 'Voltar'}</Button>
      {editable && form ? <button type="button" className="erp-fullform-save" disabled={busy} onClick={() => void issue()}>{busy ? <Loader2 className="size-4 animate-spin" /> : null}{real || !info ? 'Emitir NFS-e' : 'Emitir NFS-e (simulação)'}</button> : null}
    </div>
  </DialogContent></Dialog>
}
