'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSearchField, ErpSelectionAction, ErpSelectionBar } from '@/products/erp/frontend/components/ErpListControls'
import { ErpDateField } from '@/products/erp/frontend/components/ErpDateField'
import { DialogActions, DialogError, ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass } from './commercialUi'

type Delivery = { id: string; numero: string; data_venda: string; total: number; entrega_status: string; codigo_rastreio: string | null; url_rastreio: string | null; previsao_entrega: string | null
  separado_em: string | null; despachado_em: string | null; entregue_em: string | null; entrega_observacao: string | null; atendimento_status: string; cliente: string; cidade: string; uf: string; transportadora: string | null }
type Result = { records: Delivery[]; totais: Record<string, number> }
type Step = 'pendente' | 'separado' | 'despachado' | 'entregue' | 'retirado'

const STATUS: Record<string, { label: string; tone: 'default' | 'warning' | 'success' }> = {
  pendente: { label: 'A separar', tone: 'default' }, separado: { label: 'Separado', tone: 'warning' }, despachado: { label: 'Despachado', tone: 'warning' },
  entregue: { label: 'Entregue', tone: 'success' }, retirado: { label: 'Retirado', tone: 'success' },
}
const NEXT: Record<string, Array<[Step, string]>> = {
  pendente: [['separado', 'Marcar como separado'], ['despachado', 'Despachar'], ['retirado', 'Cliente retirou'], ['entregue', 'Marcar como entregue']],
  separado: [['despachado', 'Despachar'], ['retirado', 'Cliente retirou'], ['entregue', 'Marcar como entregue'], ['pendente', 'Voltar para a separar']],
  despachado: [['entregue', 'Marcar como entregue'], ['separado', 'Voltar para separado']],
  entregue: [['despachado', 'Desfazer entrega']], retirado: [['separado', 'Desfazer retirada']],
}
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })

// Separação e entrega: vendas confirmadas com produtos andam de "a separar" até "entregue" (ou "retirado"),
// com código e link de rastreio e data prevista. O estoque continua baixando pelo atendimento da venda.
export function DeliveriesPage() {
  const [status, setStatus] = useState('abertas')
  const [search, setSearch] = useState('')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<{ rows: Delivery[]; status: Step } | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const params = new URLSearchParams({ status, ...(search.trim() ? { busca: search.trim() } : {}) })
    try { setData(await erpJson<Result>(`/api/erp/vendas/entregas?${params}`)); setSelected([]) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as entregas.')) }
    finally { setLoading(false) }
  }, [status, search])
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer) }, [load])

  const records = data?.records ?? []
  const totals = data?.totais ?? {}
  const chosen = records.filter(row => selected.includes(row.id))
  const common = chosen.length ? (NEXT[chosen[0].entrega_status] ?? []).filter(([step]) => chosen.every(row => (NEXT[row.entrega_status] ?? []).some(([next]) => next === step))) : []

  async function quick(rows: Delivery[], next: Step) {
    if (next === 'despachado') { setEditing({ rows, status: next }); return }
    setError(null)
    try { await erpJson('/api/erp/vendas/entregas', { method: 'POST', body: { venda_ids: rows.map(row => Number(row.id)), status: next } }); void load() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível atualizar a entrega.')) }
  }

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Vendas" title="Separação e entrega" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpKpiCards countOnly activeId={status} onSelect={setStatus} loading={loading && !data} cards={[
      { id: 'pendente', label: 'A separar', value: '', count: totals.pendente ?? 0 },
      { id: 'separado', label: 'Separados', value: '', count: totals.separado ?? 0, tone: 'warning' },
      { id: 'despachado', label: 'Despachados', value: '', count: totals.despachado ?? 0, tone: 'info' },
      { id: 'entregue', label: 'Entregues (30 dias)', value: '', count: totals.entregue_30d ?? 0, tone: 'success' },
      { id: 'abertas', label: 'Em aberto', value: '', count: (totals.pendente ?? 0) + (totals.separado ?? 0) + (totals.despachado ?? 0) },
    ]} />
    {totals.atrasadas ? <p className="mx-5 mt-3 text-sm text-red-700 md:mx-8 lg:mx-10">{totals.atrasadas} entrega(s) passaram da data prevista.</p> : null}
    <ErpFilterBar><ErpSearchField value={search} onChange={setSearch} label="Pesquisar entregas" placeholder="Número, cliente ou rastreio" /></ErpFilterBar>
    <ErrorBanner error={error} />
    {chosen.length ? <ErpSelectionBar count={chosen.length}>
      {common.map(([step, label]) => <ErpSelectionAction key={step} onClick={() => void quick(chosen, step)}>{label}</ErpSelectionAction>)}
      <ErpSelectionAction onClick={() => setSelected([])}>Limpar seleção</ErpSelectionAction>
    </ErpSelectionBar> : null}
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[1000px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
        <TableHead className="w-10"><input type="checkbox" aria-label="Selecionar todas" checked={records.length > 0 && selected.length === records.length} onChange={event => setSelected(event.target.checked ? records.map(row => row.id) : [])} /></TableHead>
        <TableHead className="erp-table-identity-heading">Venda</TableHead><TableHead>Cliente</TableHead><TableHead>Previsão</TableHead><TableHead>Rastreio</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Situação</TableHead><TableHead className="w-16" />
      </TableRow></TableHeader>
      <TableBody>
        {loading && !data ? <TableRow><TableCell colSpan={8} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !records.length ? <TableRow><TableCell colSpan={8}><ErpEmptyState title="Nenhuma entrega aqui" description="As vendas confirmadas com produtos entram nesta lista para separar e despachar." /></TableCell></TableRow>
          : records.map(row => {
            const late = row.previsao_entrega && row.previsao_entrega < today() && ['pendente', 'separado', 'despachado'].includes(row.entrega_status)
            return <TableRow key={row.id}>
              <TableCell><input type="checkbox" aria-label={`Selecionar venda ${row.numero}`} checked={selected.includes(row.id)} onChange={event => setSelected(current => event.target.checked ? [...current, row.id] : current.filter(id => id !== row.id))} /></TableCell>
              <TableCell><div className="font-medium">{row.numero}</div><div className="text-xs text-gray-500">{dateLabel(row.data_venda)}{row.atendimento_status === 'atendido' ? ' · estoque baixado' : row.atendimento_status === 'parcial' ? ' · baixa parcial' : ' · estoque reservado'}</div></TableCell>
              <TableCell>{row.cliente}<div className="text-xs text-gray-500">{[row.cidade, row.uf].filter(Boolean).join('/')}{row.transportadora ? ` · ${row.transportadora}` : ''}</div></TableCell>
              <TableCell className={late ? 'text-red-700' : ''}>{dateLabel(row.previsao_entrega)}{late ? <div className="text-xs">atrasada</div> : null}</TableCell>
              <TableCell>{row.codigo_rastreio ? row.url_rastreio ? <a className="text-blue-700 underline" href={row.url_rastreio} target="_blank" rel="noreferrer noopener">{row.codigo_rastreio}</a> : row.codigo_rastreio : '—'}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(row.total)}</TableCell>
              <TableCell><ErpStatusBadge status={row.entrega_status} label={STATUS[row.entrega_status]?.label} tone={STATUS[row.entrega_status]?.tone} />
                {row.entregue_em ? <div className="text-xs text-gray-500">{dateLabel(row.entregue_em)}</div> : row.despachado_em ? <div className="text-xs text-gray-500">{dateLabel(row.despachado_em)}</div> : null}</TableCell>
              <TableCell className="text-right"><ErpRowActions items={[
                ...(NEXT[row.entrega_status] ?? []).map(([step, label]) => ({ label, onClick: () => void quick([row], step) })),
                { label: 'Editar rastreio e previsão', onClick: () => setEditing({ rows: [row], status: row.entrega_status as Step }) },
              ]} /></TableCell>
            </TableRow>
          })}
      </TableBody></Table></div>
    {editing ? <DeliveryDialog {...editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void load() }} /> : null}
  </div>
}

function DeliveryDialog({ rows, status, onClose, onDone }: { rows: Delivery[]; status: Step; onClose: () => void; onDone: () => void }) {
  const single = rows.length === 1 ? rows[0] : null
  const [code, setCode] = useState(single?.codigo_rastreio ?? '')
  const [url, setUrl] = useState(single?.url_rastreio ?? '')
  const [forecast, setForecast] = useState(single?.previsao_entrega ?? '')
  const [note, setNote] = useState(single?.entrega_observacao ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try {
      await erpJson('/api/erp/vendas/entregas', { method: 'POST', body: { venda_ids: rows.map(row => Number(row.id)), status,
        ...(single ? { codigo_rastreio: code.trim() || null, url_rastreio: url.trim() || null, observacao: note.trim() || null } : {}), ...(forecast ? { previsao_entrega: forecast } : {}) } })
      onDone()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{status === 'despachado' ? `Despachar ${single ? `venda ${single.numero}` : `${rows.length} vendas`}` : `Entrega da venda ${single?.numero ?? ''}`}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2">
      {single ? <>
        <Field label="Código de rastreio"><input className={inputClass} maxLength={80} value={code} onChange={event => setCode(event.target.value)} placeholder="Ex.: AB123456789BR" /></Field>
        <Field label="Link de rastreio (opcional)"><input className={inputClass} type="url" maxLength={500} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://" /></Field>
      </> : <p className="text-sm text-gray-500">Para informar o código de rastreio, despache uma venda por vez.</p>}
      <Field label="Previsão de entrega"><ErpDateField label="Previsão de entrega" value={forecast} onChange={setForecast} clearable /></Field>
      {single ? <Field label="Observação"><input className={inputClass} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></Field> : null}
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label={status === 'despachado' ? 'Despachar' : 'Salvar'} />
  </DialogContent></Dialog>
}
