'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { DialogActions, DialogError, ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'

type Config = { ativo: boolean; dias_antes: number[]; no_vencimento: boolean; dias_depois: number[]; enviar_email: boolean; preparar_whatsapp: boolean; assunto: string; mensagem: string; responder_para: string | null }
type Item = { parcela_id: string; descricao: string; cliente: string; vencimento: string; valor: number; email: string | null; telefone: string | null; dias: number; momento_hoje: number | null
  situacao: string; whatsapp_link: string | null; whatsapp_hoje: boolean; email_hoje: boolean; ultimo: { canal: string; status: string; enviado_em: string } | null }
type History = { id: string; cliente: string; valor: number; momento: number; canal: string; destinatario: string | null; status: string; erro: string | null; manual: boolean; enviado_em: string }
type Result = { hoje: string; config: Config; email_ligado: boolean; records: Item[]; historico: History[]; resumo: { hoje: number; vencidas: number; sem_contato: number; valor_vencido: number } }

const BEFORE = [1, 2, 3, 4, 5, 6, 7, 10, 15, 30]
const AFTER = [1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60, 90]
const SEND_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'default' }> = {
  enviado: { label: 'E-mail enviado', tone: 'success' }, aberto_whatsapp: { label: 'WhatsApp aberto', tone: 'success' }, preparado: { label: 'WhatsApp a enviar', tone: 'warning' },
  falha: { label: 'Falhou', tone: 'danger' }, sem_contato: { label: 'Sem contato', tone: 'default' },
}

// Lembretes de cobrança: a rotina diária manda os e-mails e prepara os WhatsApps do dia; aqui fica a fila,
// o envio manual de qualquer parcela e o histórico. WhatsApp abre o app com a mensagem pronta.
export function CollectionRemindersPage() {
  const [data, setData] = useState<Result | null>(null)
  const [filter, setFilter] = useState('hoje')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const [sending, setSending] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await erpJson<Result>('/api/erp/financeiro/lembretes')) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar os lembretes.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const rows = useMemo(() => (data?.records ?? []).filter(row => filter === 'hoje' ? row.momento_hoje !== null : filter === 'vencidas' ? row.dias > 0 : filter === 'sem_contato' ? !row.email && !row.telefone : true), [data, filter])

  async function send(row: Item, canal: 'email' | 'whatsapp') {
    setSending(`${row.parcela_id}:${canal}`); setError(null); setNotice(null)
    // A janela abre antes da resposta para o navegador não bloquear o pop-up.
    const popup = canal === 'whatsapp' ? window.open('', '_blank') : null
    try {
      const result = await erpJson<{ link?: string; para?: string }>('/api/erp/financeiro/lembretes/enviar', { method: 'POST', body: { parcela_id: Number(row.parcela_id), canal } })
      if (canal === 'whatsapp' && result.link) { if (popup) popup.location.href = result.link; else window.open(result.link, '_blank') }
      else setNotice(`Lembrete enviado para ${result.para}.`)
      void load()
    } catch (sendError) { popup?.close(); setError(errorMessage(sendError, 'Não foi possível enviar o lembrete.')) }
    finally { setSending(null) }
  }

  const config = data?.config
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Financeiro" title="Lembretes de cobrança" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: 'Configurar lembretes', primary: true, onClick: () => setConfiguring(true), disabled: !config }]} />
    {config ? <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">
      {config.ativo
        ? `Ligado: ${[...config.dias_antes.map(day => `${day} dia${day > 1 ? 's' : ''} antes`), ...(config.no_vencimento ? ['no vencimento'] : []), ...config.dias_depois.map(day => `${day} dia${day > 1 ? 's' : ''} depois`)].join(', ')}. `
        : 'Desligado: nada sai sozinho. Os botões de envio de cada parcela funcionam mesmo assim. '}
      {data?.email_ligado ? 'E-mail pronto para enviar.' : 'O envio de e-mail ainda não foi ligado no servidor; use o WhatsApp ou peça para ligar o Amazon SES.'}
    </p> : null}
    <ErpKpiCards activeId={filter} onSelect={setFilter} loading={loading && !data} cards={[
      { id: 'hoje', label: 'Lembretes de hoje', value: String(data?.resumo.hoje ?? 0), count: data?.resumo.hoje ?? 0, tone: 'warning' },
      { id: 'vencidas', label: 'Vencidas', value: currency(data?.resumo.valor_vencido), count: data?.resumo.vencidas ?? 0, tone: 'danger' },
      { id: 'sem_contato', label: 'Sem contato', value: String(data?.resumo.sem_contato ?? 0), count: data?.resumo.sem_contato ?? 0 },
      { id: 'todas', label: 'Em aberto', value: currency((data?.records ?? []).reduce((sum, row) => sum + row.valor, 0)), count: data?.records.length ?? 0 },
    ]} />
    <ErrorBanner error={error} />
    {notice ? <p role="status" className="mx-5 mt-3 rounded-md bg-emerald-50 px-4 py-2 text-sm text-emerald-800 md:mx-8 lg:mx-10">{notice}</p> : null}
    <div className="mt-3 min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[980px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Cliente</TableHead><TableHead>Parcela</TableHead><TableHead>Vencimento</TableHead><TableHead className="text-right">Em aberto</TableHead><TableHead>Contato</TableHead><TableHead>Último lembrete</TableHead><TableHead className="w-48" /></TableRow></TableHeader>
      <TableBody>
        {loading && !data ? <TableRow><TableCell colSpan={7} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !rows.length ? <TableRow><TableCell colSpan={7}><ErpEmptyState title={filter === 'hoje' ? 'Nenhum lembrete para hoje' : 'Nenhuma parcela'} description={filter === 'hoje' ? 'As parcelas aparecem aqui nos dias configurados antes e depois do vencimento.' : undefined} /></TableCell></TableRow>
          : rows.map(row => <TableRow key={row.parcela_id}>
            <TableCell className="font-medium">{row.cliente}</TableCell>
            <TableCell className="max-w-64 truncate" title={row.descricao}>{row.descricao}</TableCell>
            <TableCell>{dateLabel(row.vencimento)}<div className={`text-xs ${row.dias > 0 ? 'text-red-700' : 'text-gray-500'}`}>{row.situacao}</div></TableCell>
            <TableCell className="text-right tabular-nums">{currency(row.valor)}</TableCell>
            <TableCell className="text-xs">{row.email ?? <span className="text-gray-400">sem e-mail</span>}<br />{row.telefone ?? <span className="text-gray-400">sem celular</span>}</TableCell>
            <TableCell>{row.ultimo ? <><ErpStatusBadge status={row.ultimo.status} label={SEND_STATUS[row.ultimo.status]?.label} tone={SEND_STATUS[row.ultimo.status]?.tone} /><div className="text-xs text-gray-500">{dateLabel(row.ultimo.enviado_em)}</div></> : <span className="text-gray-400">—</span>}</TableCell>
            <TableCell className="text-right"><div className="flex justify-end gap-2">
              <button type="button" disabled={!row.whatsapp_link || sending !== null} onClick={() => void send(row, 'whatsapp')} className="rounded-md border border-[#dfdfdc] px-2.5 py-1.5 text-xs font-medium disabled:opacity-40" title={row.whatsapp_link ? 'Abre o WhatsApp com a mensagem pronta' : 'Sem celular válido'}>{sending === `${row.parcela_id}:whatsapp` ? '...' : row.whatsapp_hoje ? 'WhatsApp ✓' : 'WhatsApp'}</button>
              <button type="button" disabled={!row.email || !data?.email_ligado || sending !== null} onClick={() => void send(row, 'email')} className="rounded-md border border-[#dfdfdc] px-2.5 py-1.5 text-xs font-medium disabled:opacity-40">{sending === `${row.parcela_id}:email` ? '...' : row.email_hoje ? 'E-mail ✓' : 'E-mail'}</button>
            </div></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    {data?.historico.length ? <section className="mx-5 mt-6 pb-8 md:mx-8 lg:mx-10">
      <h2 className="mb-2 text-sm font-semibold">Últimos envios</h2>
      <div className="overflow-x-auto"><Table className="erp-workspace-table min-w-[760px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Quando</TableHead><TableHead>Cliente</TableHead><TableHead>Canal</TableHead><TableHead>Para</TableHead><TableHead>Situação</TableHead><TableHead>Origem</TableHead></TableRow></TableHeader>
        <TableBody>{data.historico.map(row => <TableRow key={row.id}>
          <TableCell>{new Date(row.enviado_em).toLocaleString('pt-BR')}</TableCell><TableCell>{row.cliente}</TableCell><TableCell>{row.canal === 'email' ? 'E-mail' : 'WhatsApp'}</TableCell>
          <TableCell className="text-xs">{row.destinatario ?? '—'}</TableCell>
          <TableCell><ErpStatusBadge status={row.status} label={SEND_STATUS[row.status]?.label} tone={SEND_STATUS[row.status]?.tone} />{row.erro ? <div className="max-w-72 truncate text-xs text-red-700" title={row.erro}>{row.erro}</div> : null}</TableCell>
          <TableCell>{row.manual ? 'Manual' : 'Automático'}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
    </section> : null}
    {configuring && config ? <ConfigDialog config={config} onClose={() => setConfiguring(false)} onDone={() => { setConfiguring(false); void load() }} /> : null}
  </div>
}

function DayToggles({ label, options, value, onChange, suffix }: { label: string; options: number[]; value: number[]; onChange: (value: number[]) => void; suffix: string }) {
  return <fieldset className="grid gap-2"><legend className="text-sm font-medium">{label}</legend>
    <div className="flex flex-wrap gap-1.5">{options.map(day => {
      const on = value.includes(day)
      return <button key={day} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(item => item !== day) : [...value, day])}
        className={`rounded-md border px-2.5 py-1 text-xs ${on ? 'border-[#142000] bg-[#142000] text-white' : 'border-[#dfdfdc] bg-white'}`}>{day} {suffix}</button>
    })}</div>
  </fieldset>
}

function ConfigDialog({ config, onClose, onDone }: { config: Config; onClose: () => void; onDone: () => void }) {
  const [draft, setDraft] = useState<Config>(config)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const update = (patch: Partial<Config>) => setDraft(current => ({ ...current, ...patch }))
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/financeiro/lembretes', { method: 'PUT', body: { ...draft, responder_para: draft.responder_para?.trim() || null } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar a configuração.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Configurar lembretes de cobrança</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={draft.ativo} onChange={event => update({ ativo: event.target.checked })} /> Enviar lembretes automaticamente todo dia</label>
      <DayToggles label="Antes do vencimento" options={BEFORE} value={draft.dias_antes} onChange={dias_antes => update({ dias_antes })} suffix="d" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={draft.no_vencimento} onChange={event => update({ no_vencimento: event.target.checked })} /> No dia do vencimento</label>
      <DayToggles label="Depois do vencimento" options={AFTER} value={draft.dias_depois} onChange={dias_depois => update({ dias_depois })} suffix="d" />
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={draft.enviar_email} onChange={event => update({ enviar_email: event.target.checked })} /> Enviar por e-mail</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={draft.preparar_whatsapp} onChange={event => update({ preparar_whatsapp: event.target.checked })} /> Preparar WhatsApp na fila do dia</label>
      </div>
      <Field label="Responder para (e-mail, opcional)"><input className={inputClass} type="email" value={draft.responder_para ?? ''} onChange={event => update({ responder_para: event.target.value })} placeholder="financeiro@suaempresa.com.br" /></Field>
      <Field label="Assunto"><input className={inputClass} maxLength={200} value={draft.assunto} onChange={event => update({ assunto: event.target.value })} /></Field>
      <Field label="Mensagem"><textarea className={`${inputClass} h-48 py-2`} maxLength={4000} value={draft.mensagem} onChange={event => update({ mensagem: event.target.value })} /></Field>
      <p className="text-xs text-gray-500">Use no texto: {'{cliente}'}, {'{valor}'}, {'{vencimento}'}, {'{situacao}'} (ex.: “vence em 3 dias”), {'{descricao}'} e {'{empresa}'}. O e-mail usa o e-mail de cobrança da venda ou do cliente; o WhatsApp, o WhatsApp de cobrança ou o celular.</p>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar" />
  </DialogContent></Dialog>
}
