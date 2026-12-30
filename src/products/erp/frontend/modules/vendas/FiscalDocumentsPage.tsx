'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Download, Loader2, Plus, Send } from 'lucide-react'

import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpMonthField, ErpRowActions, ErpSearchField, ErpSelectField, monthBounds } from '@/products/erp/frontend/components/ErpListControls'
import { ErpListPagination } from '@/products/erp/frontend/components/ErpListPagination'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { erpClientMonthStart } from '@/products/erp/frontend/services/erpTimeZone'
import { listKpiCards, type KpiValues } from '@/products/erp/shared/listKpis'
import { NOTE_TYPE_LABEL, noteStatusLabel, noteStatusTone } from '@/products/erp/shared/saleNotes'
import { DialogActions, DialogError, ErrorBanner, currency, dateLabel, erpJson, errorMessage } from './commercialUi'
import { saleRoute, saleSummaryRoute } from './salesRoutes'
import { useNoteEmail } from './useNoteEmail'

type Doc = { id: string; tipo: 'nfse' | 'nfe' | 'nfce'; direcao: 'saida' | 'entrada'; finalidade: string; modo_operacao: 'real' | 'simulacao'; numero: string | null; serie: string | null
  status: string; chave_acesso: string | null; valor_total: number | null; venda_id: string | null; venda_numero: string | null; compra_id: string | null; data: string; contraparte: string | null; email: string | null; erro_mensagem: string | null }
type Eligible = { id: string; numero: string; data_venda: string; total: number; cliente: string | null }
type BatchResult = { venda_id: string; nota_id: string | null; status: 'emitida' | 'aguardando' | 'falha'; mensagem: string }

const DIRECTIONS: Array<[string, string]> = [['saida', 'Emitidas pela empresa'], ['entrada', 'Recebidas / compras']]
const SCREENS = { todas: 'Todas as notas', nfe: 'Notas fiscais de produto', nfce: 'Notas fiscais ao consumidor' } as const
const typeLabel = (doc: Doc) => `${NOTE_TYPE_LABEL[doc.tipo]}${doc.finalidade === 'devolucao' ? ' de devolução' : ''}`
const finished = (doc: Doc) => ['emitida', 'cancelada'].includes(doc.status)
function files(doc: Doc) {
  if (!finished(doc) || doc.direcao !== 'saida') return []
  if (doc.tipo === 'nfse') return [['PDF', `/api/erp/notas-servico/${doc.id}/pdf`], ...(doc.modo_operacao === 'real' || doc.status === 'emitida' ? [['XML', `/api/erp/notas-servico/${doc.id}/xml`]] : [])]
  return doc.modo_operacao === 'real' ? [['DANFE', `/api/erp/notas-produto/${doc.id}/danfe`], ['XML', `/api/erp/notas-produto/${doc.id}/xml`]] : []
}
/** Onde a nota é tratada: a venda dela, a tela da NFS-e ou a compra. */
const screenOf = (doc: Doc) => doc.tipo === 'nfse' ? `/erp/vendas/notas-fiscais?nota_id=${doc.id}` : doc.direcao === 'entrada' && doc.finalidade !== 'devolucao' ? '/erp/compras/notas-compra'
  : doc.compra_id ? '/erp/compras/pedidos-compra' : doc.venda_id ? saleSummaryRoute(doc.venda_id) : saleRoute('venda')

// As notas da empresa com a mesma cara em todas as abas: mês, busca, totais em reais por situação, a venda de cada nota
// e o motivo da falha à vista. `kind`: "todas" (com as de compra e o pacote do contador), só NF-e ou só NFC-e.
export function FiscalDocumentsPage({ kind = 'todas' }: { kind?: keyof typeof SCREENS } = {}) {
  const all = kind === 'todas'
  const [month, setMonth] = useState(() => erpClientMonthStart())
  const [direction, setDirection] = useState(all ? '' : 'saida')
  const [query, setQuery] = useState('')
  const [kpi, setKpi] = useState('todos')
  const [kpis, setKpis] = useState<KpiValues | null>(null)
  const [page, setPage] = useState(1)
  const [records, setRecords] = useState<Doc[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [batch, setBatch] = useState(false)
  const canManage = useErpAccess().can('erp.vendas.gerenciar')
  const emailNote = useNoteEmail()
  const router = useRouter()
  const download = (url: string) => { window.open(url, '_blank', 'noopener') }

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const range = monthBounds(month)
    const params = new URLSearchParams({ inicio: range.start, fim: range.end, pagina: String(page), por_pagina: '50' })
    if (!all) params.set('tipo', kind)
    if (direction) params.set('direcao', direction)
    if (query) params.set('busca', query)
    if (kpi !== 'todos') params.set('kpi', kpi)
    try { const result = await erpJson<{ records: Doc[]; total: number; kpis: KpiValues }>(`/api/erp/documentos-fiscais?${params}`); setRecords(result.records); setTotal(result.total); setKpis(result.kpis) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as notas.')) }
    finally { setLoading(false) }
  }, [month, all, kind, direction, query, kpi, page])
  useEffect(() => { void load() }, [load])

  async function email(doc: Doc) {
    setError(null); setNotice(null)
    try { const sent = await emailNote({ ...doc, rotulo: typeLabel(doc), valor: doc.valor_total, cliente: doc.contraparte ?? '', email: doc.email ?? '' }); if (sent) setNotice(sent) }
    catch (sendError) { setError(errorMessage(sendError, 'Não foi possível enviar o e-mail.')) }
  }

  const packageMonth = monthBounds(month).start.slice(0, 7)
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Notas fiscais" title={SCREENS[kind]} menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }, { label: 'Configurar notas fiscais', onSelect: () => router.push('/configuracoes?secao=notas') }]} />
    <ErpActionBar actions={[
      ...(canManage ? [{ label: 'Nova venda', primary: true, icon: <Plus className="size-4" />, onClick: () => router.push(`${saleRoute('venda')}?novo=venda`) },
        { label: `Emitir ${kind === 'nfce' ? 'NFC-e' : 'NF-e'} em lote`, icon: <Send className="size-4" />, onClick: () => setBatch(true) }] : []),
      ...(all ? [{ label: 'Pacote do contador', icon: <Download className="size-4" />, onClick: () => download(`/api/erp/documentos-fiscais/pacote-contador?mes=${packageMonth}`) }] : []),
    ]} />
    <ErpFilterBar>
      <ErpMonthField month={month} onChange={value => { setMonth(value); setPage(1) }} />
      {all ? <ErpSelectField label="Direção" value={direction} options={DIRECTIONS} onChange={value => { setDirection(value); setPage(1) }} allLabel="Emitidas e recebidas" /> : null}
      <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1) }} placeholder="Número, venda ou cliente" />
    </ErpFilterBar>
    <ErpKpiCards loading={!kpis} activeId={kpi} onSelect={id => { setKpi(id); setPage(1) }} cards={listKpiCards('notas', kpis).map(card => ({ ...card, value: currency(card.amount) }))} />
    {notice ? <div role="status" className="mx-5 mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 md:mx-8 lg:mx-10">{notice}</div> : null}
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table mt-3 min-w-[960px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Data</TableHead><TableHead>Número</TableHead><TableHead>Venda</TableHead><TableHead className="erp-table-identity-heading">{all ? 'Cliente ou fornecedor' : 'Cliente'}</TableHead><TableHead className="text-right">Valor (R$)</TableHead><TableHead>Situação</TableHead><TableHead className="erp-col-actions w-32" /></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={7} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={7}><ErpEmptyState title="Nenhuma nota neste mês" description="Mude o mês ou os filtros." /></TableCell></TableRow>
          : records.map(doc => { const failed = noteStatusTone(doc.status) === 'danger'; return <TableRow key={doc.id} className={failed ? 'erp-row-failed' : undefined}>
            <TableCell className="whitespace-nowrap">{dateLabel(doc.data)}</TableCell>
            <TableCell><div className="whitespace-nowrap font-medium">{typeLabel(doc)} {finished(doc) ? `${doc.numero ?? ''}${doc.serie ? `-${doc.serie}` : ''}` : ''}</div>
              {doc.direcao === 'entrada' || doc.modo_operacao === 'simulacao' ? <div className="text-xs text-gray-500">{[doc.direcao === 'entrada' && 'Recebida', doc.modo_operacao === 'simulacao' && 'Simulada, sem validade fiscal'].filter(Boolean).join(' · ')}</div> : null}</TableCell>
            <TableCell>{doc.venda_id ? <button type="button" className="erp-linkbtn whitespace-nowrap" onClick={() => router.push(saleSummaryRoute(doc.venda_id!))}>{doc.venda_numero ?? doc.venda_id}</button> : <span className="text-[#aaa]">—</span>}</TableCell>
            <TableCell>{doc.contraparte ?? '—'}</TableCell>
            <TableCell className="text-right font-medium tabular-nums">{currency(doc.valor_total)}</TableCell>
            <TableCell><ErpStatusBadge status={doc.status} label={noteStatusLabel(doc.status)} tone={noteStatusTone(doc.status)} />{failed && doc.erro_mensagem ? <p className="mt-1 max-w-[320px] text-[12px] leading-4 text-[#b3382f]">{doc.erro_mensagem}</p> : null}</TableCell>
            <TableCell className="erp-col-actions text-right"><ErpRowActions items={[
              { label: doc.tipo === 'nfse' ? 'Abrir nota' : doc.venda_id ? 'Abrir venda' : 'Abrir na tela de origem', onClick: () => router.push(screenOf(doc)) },
              ...files(doc).map(([name, url]) => ({ label: `Baixar ${name}`, onClick: () => download(url) })),
              doc.modo_operacao === 'real' && doc.direcao === 'saida' && finished(doc) && { label: 'Enviar por e-mail', onClick: () => void email(doc) },
            ]} /></TableCell>
          </TableRow> })}
      </TableBody></Table></div>
    <ErpListPagination page={page} count={records.length} total={total} hasMore={page * 50 < total} loading={loading} onPage={setPage} />
    {batch ? <BatchDialog initialModel={kind === 'nfce' ? 65 : 55} onClose={() => setBatch(false)} onDone={() => void load()} /> : null}
  </div>
}

function BatchDialog({ initialModel, onClose, onDone }: { initialModel: 55 | 65; onClose: () => void; onDone: () => void }) {
  const [sales, setSales] = useState<Eligible[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [modelo, setModelo] = useState<55 | 65>(initialModel)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<BatchResult[] | null>(null)
  // Uma chave por abertura do diálogo: repetir o envio do mesmo lote não emite duas vezes.
  const [key] = useState(() => crypto.randomUUID())
  useEffect(() => { erpJson<{ records: Eligible[] }>('/api/erp/notas-produto/lote').then(result => setSales(result.records)).catch(loadError => setError(errorMessage(loadError, 'Não foi possível carregar as vendas.'))) }, [])
  const visible = (sales ?? []).filter(sale => !query || `${sale.numero} ${sale.cliente ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const toggle = (id: string) => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else if (next.size < 50) next.add(id); return next })
  const byId = new Map((sales ?? []).map(sale => [sale.id, sale]))

  async function emit() {
    setSaving(true); setError(null)
    try { const out = await erpJson<{ resultados: BatchResult[] }>('/api/erp/notas-produto/lote', { method: 'POST', body: { chave_operacao: key, modelo, venda_ids: [...picked].map(Number) } }); setResults(out.resultados); onDone() }
    catch (emitError) { setError(errorMessage(emitError, 'Não foi possível emitir o lote.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value && !saving) onClose() }}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Emitir notas em lote</DialogTitle></DialogHeader>
    {results ? <div className="grid gap-2 py-2">
      <p className="text-sm text-gray-600">{results.filter(item => item.status === 'emitida').length} autorizada(s), {results.filter(item => item.status === 'aguardando').length} aguardando a SEFAZ, {results.filter(item => item.status === 'falha').length} com erro.</p>
      {results.map(item => <div key={item.venda_id} className="flex items-start justify-between gap-3 rounded-md border border-[#e7e7e4] p-2 text-sm">
        <span>Venda {byId.get(item.venda_id)?.numero ?? item.venda_id} · {byId.get(item.venda_id)?.cliente ?? ''}</span>
        <span className={item.status === 'falha' ? 'text-rose-700' : item.status === 'emitida' ? 'text-emerald-700' : 'text-amber-700'}>{item.mensagem}</span></div>)}
      <DialogActions onCancel={onClose} onConfirm={onClose} saving={false} label="Fechar" />
    </div> : <div className="grid gap-3 py-2">
      <p className="text-sm text-gray-600">Vendas confirmadas sem NF-e emitida. Cada nota vai ao provedor fiscal real e à SEFAZ, uma por vez (até 50 por lote); o erro de uma não para as outras.</p>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" checked={modelo === 55} onChange={() => setModelo(55)} /> NF-e (modelo 55)</label>
        <label className="flex items-center gap-2"><input type="radio" checked={modelo === 65} onChange={() => setModelo(65)} /> NFC-e (modelo 65)</label>
        <Input className="ml-auto h-9 max-w-56" placeholder="Buscar venda ou cliente" value={query} onChange={event => setQuery(event.target.value)} aria-label="Buscar venda" />
      </div>
      {!sales && !error ? <Loader2 className="mx-auto size-5 animate-spin" /> : visible.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Nenhuma venda pronta para NF-e.</p>
        : <div className="max-h-80 overflow-y-auto rounded-md border border-[#e7e7e4]">{visible.map(sale => <label key={sale.id} className="flex cursor-pointer items-center gap-3 border-b border-[#f0f0ee] px-3 py-2 text-sm last:border-0 hover:bg-[#fbfbfa]">
          <Checkbox checked={picked.has(sale.id)} onCheckedChange={() => toggle(sale.id)} aria-label={`Venda ${sale.numero}`} />
          <span className="w-24 font-medium">{sale.numero}</span><span className="flex-1 truncate">{sale.cliente ?? '—'}</span><span className="text-gray-500">{dateLabel(sale.data_venda)}</span><span className="w-28 text-right tabular-nums">{currency(sale.total)}</span></label>)}</div>}
      <DialogError error={error} />
      <DialogActions onCancel={onClose} onConfirm={() => void emit()} saving={saving} disabled={!picked.size} label={`Emitir ${picked.size || ''} nota(s)`.replace('  ', ' ')} />
    </div>}
  </DialogContent></Dialog>
}
