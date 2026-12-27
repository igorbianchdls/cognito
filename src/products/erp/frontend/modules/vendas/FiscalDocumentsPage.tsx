'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Download, Loader2, Send } from 'lucide-react'

import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useErpPrompt } from '@/products/erp/frontend/components/ErpConfirmation'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpFilterField, ErpRowActions, ErpSearchField, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpListPagination } from '@/products/erp/frontend/components/ErpListPagination'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'
import { SaleTypeField, type SaleTypeFilter } from './saleTypeFilter'
import { DialogActions, DialogError, ErrorBanner, currency, dateLabel, erpJson, errorMessage } from './commercialUi'

type Doc = { id: string; tipo: 'nfse' | 'nfe' | 'nfce'; direcao: 'saida' | 'entrada'; finalidade: string; modo_operacao: 'real' | 'simulacao'; numero: string | null; serie: string | null
  status: string; chave_acesso: string | null; valor_total: number | null; venda_id: string | null; compra_id: string | null; data: string; contraparte: string | null; email: string | null; erro_mensagem: string | null }
type Summary = { emitidas: number; com_erro: number; em_andamento: number; rascunhos: number; total_emitido: number }
type Eligible = { id: string; numero: string; data_venda: string; total: number; cliente: string | null }
type BatchResult = { venda_id: string; nota_id: string | null; status: 'emitida' | 'aguardando' | 'falha'; mensagem: string }

const TYPES: Array<[string, string]> = [['nfse', 'NFS-e'], ['nfe', 'NF-e'], ['nfce', 'NFC-e']]
const DIRECTIONS: Array<[string, string]> = [['saida', 'Emitidas pela empresa'], ['entrada', 'Recebidas / compras']]
const STATUSES: Array<[string, string]> = [['emitida', 'Emitida'], ['aguardando_retorno', 'Aguardando retorno'], ['falha', 'Com erro'], ['rascunho', 'Rascunho'], ['cancelada', 'Cancelada']]
const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'default'> = { emitida: 'success', cancelada: 'danger', falha: 'danger', rejeitada: 'danger', aguardando_retorno: 'warning', rascunho: 'default' }
const STATUS_LABEL: Record<string, string> = { emitida: 'Emitida', cancelada: 'Cancelada', falha: 'Com erro', rejeitada: 'Rejeitada', aguardando_retorno: 'Aguardando retorno', rascunho: 'Rascunho', processando: 'Processando' }
const monthShift = (month: string, delta: number) => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1)); return d.toISOString().slice(0, 7) }
const monthEnd = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
const kind = (doc: Doc) => `${doc.tipo === 'nfse' ? 'NFS-e' : doc.tipo === 'nfce' ? 'NFC-e' : 'NF-e'}${doc.finalidade === 'devolucao' ? ' de devolução' : ''}`
function files(doc: Doc) {
  if (!['emitida', 'cancelada'].includes(doc.status) || doc.direcao !== 'saida') return []
  if (doc.tipo === 'nfse') return [['PDF', `/api/erp/notas-servico/${doc.id}/pdf`], ...(doc.modo_operacao === 'real' || doc.status === 'emitida' ? [['XML', `/api/erp/notas-servico/${doc.id}/xml`]] : [])]
  return doc.modo_operacao === 'real' ? [['DANFE', `/api/erp/notas-produto/${doc.id}/danfe`], ['XML', `/api/erp/notas-produto/${doc.id}/xml`]] : []
}
const screenOf = (doc: Doc) => doc.tipo === 'nfse' ? '/erp/vendas/notas-fiscais' : doc.direcao === 'entrada' && doc.finalidade !== 'devolucao' ? '/erp/compras/notas-compra' : doc.compra_id ? '/erp/compras/pedidos-compra' : '/erp/vendas/pedidos'

// Todas as notas fiscais num lugar: NFS-e, NF-e, NFC-e (inclusive devoluções) e notas de compra, com filtros, arquivos,
// envio por e-mail, emissão de NF-e em lote e o pacote do mês para o contador.
/** `productOnly`: a aba Notas fiscais de produto (menu Produtos) mostra só NF-e e NFC-e emitidas pela empresa. */
/** `typeFilter`: a aba Notas fiscais do menu Vendas mostra as emitidas pela empresa, com o filtro de tipo. */
export function FiscalDocumentsPage({ productOnly = false, typeFilter }: { productOnly?: boolean; typeFilter?: SaleTypeFilter } = {}) {
  const typeValue = typeFilter?.value ?? ''
  const [month, setMonth] = useState(erpClientToday().slice(0, 7))
  const [filters, setFilters] = useState({ tipo: productOnly ? 'produto' : '', direcao: productOnly || typeFilter ? 'saida' : '', status: '', busca: '' })
  const [page, setPage] = useState(1)
  const [records, setRecords] = useState<Doc[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [batch, setBatch] = useState(false)
  const prompt = useErpPrompt()
  const router = useRouter()
  const download = (url: string) => { window.open(url, '_blank', 'noopener') }

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const params = new URLSearchParams({ inicio: `${month}-01`, fim: monthEnd(month), pagina: String(page), por_pagina: '50' })
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
    if (typeValue) params.set('tipo', typeValue === 'servico' ? 'nfse' : 'produto')
    try { const result = await erpJson<{ records: Doc[]; total: number; summary: Summary }>(`/api/erp/documentos-fiscais?${params}`); setRecords(result.records); setTotal(result.total); setSummary(result.summary) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as notas.')) }
    finally { setLoading(false) }
  }, [month, filters, page, typeValue])
  useEffect(() => { void load() }, [load])
  const setFilter = (key: keyof typeof filters) => (value: string) => { setFilters(current => ({ ...current, [key]: value })); setPage(1) }

  async function email(doc: Doc) {
    const to = await prompt({ title: `Enviar ${kind(doc)} ${doc.numero ?? ''} por e-mail`, description: 'Vão anexados o PDF e o XML da nota.', inputLabel: 'E-mail do destinatário', type: 'text', minimumLength: 5, maximum: 254,
      defaultValue: doc.email ?? '', details: `${doc.contraparte ?? ''} · ${currency(doc.valor_total)}`, confirmLabel: 'Enviar' })
    if (!to) return
    setError(null); setNotice(null)
    try { const result = await erpJson<{ para: string }>(`/api/erp/documentos-fiscais/${doc.id}/email`, { method: 'POST', body: { para: to.trim() } }); setNotice(`Nota enviada para ${result.para}.`) }
    catch (sendError) { setError(errorMessage(sendError, 'Não foi possível enviar o e-mail.')) }
  }

  const cards: Array<[string, string, string]> = summary ? [['Emitidas no mês', String(summary.emitidas), 'emitida'], ['Total emitido', currency(summary.total_emitido), ''],
    ['Em andamento', String(summary.em_andamento), 'aguardando_retorno'], ['Com erro', String(summary.com_erro), 'falha'], ['Rascunhos', String(summary.rascunhos), 'rascunho']] : []
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section={typeFilter ? 'Vendas' : productOnly ? 'Produtos' : 'Configurações'} title={typeFilter ? 'Notas fiscais' : productOnly ? 'Notas fiscais de produto' : 'Todas as notas'} menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }, { label: 'Configurar notas fiscais', onSelect: () => router.push('/configuracoes?secao=notas') }]} />
    <ErpActionBar actions={[
      { label: 'Emitir NF-e em lote', primary: true, icon: <Send className="size-4" />, onClick: () => setBatch(true) },
      ...(typeFilter && !typeValue ? [{ label: 'Emitir nota de serviço', onClick: () => typeFilter.onChange('servico') }] : []),
      ...(productOnly || typeFilter ? [] : [{ label: 'Pacote do contador', icon: <Download className="size-4" />, onClick: () => download(`/api/erp/documentos-fiscais/pacote-contador?mes=${month}`) }]),
    ]} />
    <ErpFilterBar>
      {typeFilter ? <SaleTypeField filter={typeFilter} onChanged={() => setPage(1)} /> : null}
      <ErpFilterField label="Mês"><div className="erp-period">
        <button type="button" className="erp-period-arrow" aria-label="Mês anterior" onClick={() => { setMonth(monthShift(month, -1)); setPage(1) }}><ChevronLeft className="size-4" /></button>
        <span className="erp-period-month">{month.slice(5)}/{month.slice(0, 4)}</span>
        <button type="button" className="erp-period-arrow" aria-label="Próximo mês" onClick={() => { setMonth(monthShift(month, 1)); setPage(1) }}><ChevronRight className="size-4" /></button>
      </div></ErpFilterField>
      {typeFilter ? null : productOnly ? <ErpSelectField label="Tipo" value={filters.tipo === 'produto' ? '' : filters.tipo} options={TYPES.filter(([id]) => id !== 'nfse')} onChange={value => setFilter('tipo')(value || 'produto')} allLabel="NF-e e NFC-e" /> : <>
        <ErpSelectField label="Tipo" value={filters.tipo} options={TYPES} onChange={setFilter('tipo')} allLabel="Todos" />
        <ErpSelectField label="Direção" value={filters.direcao} options={DIRECTIONS} onChange={setFilter('direcao')} allLabel="Todas" />
      </>}
      <ErpSelectField label="Situação" value={filters.status} options={STATUSES} onChange={setFilter('status')} allLabel="Todas" />
      <ErpSearchField value={filters.busca} onChange={setFilter('busca')} label="Pesquisar notas" placeholder="Número, chave ou cliente" />
    </ErpFilterBar>
    {cards.length ? <div className="mx-5 mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5 md:mx-8 lg:mx-10">{cards.map(([title, value, status]) =>
      <button key={title} type="button" disabled={!status} onClick={() => setFilter('status')(filters.status === status ? '' : status)}
        className={`rounded-md border p-3 text-left ${filters.status && filters.status === status ? 'border-[#9fbf00] bg-[#f7fde0]' : 'border-[#e7e7e4]'} ${status ? 'hover:bg-[#fbfbfa]' : 'cursor-default'}`}>
        <div className="text-xs text-gray-500">{title}</div><div className="text-lg font-semibold tabular-nums">{value}</div></button>)}</div> : null}
    {notice ? <div role="status" className="mx-5 mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 md:mx-8 lg:mx-10">{notice}</div> : null}
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table mt-3 min-w-[920px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Data</TableHead><TableHead>Nota</TableHead><TableHead className="erp-table-identity-heading">Contraparte</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Situação</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={6} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={6}><ErpEmptyState title="Nenhuma nota neste mês" description="Mude o mês ou os filtros." /></TableCell></TableRow>
          : records.map(doc => <TableRow key={doc.id}>
            <TableCell>{dateLabel(doc.data)}</TableCell>
            <TableCell><div className="font-medium">{kind(doc)} {doc.numero ?? '—'}{doc.serie ? `-${doc.serie}` : ''}</div>
              <div className="text-xs text-gray-500">{doc.direcao === 'entrada' ? 'Entrada' : 'Saída'}{doc.modo_operacao === 'simulacao' ? ' · simulada, sem validade fiscal' : ''}</div></TableCell>
            <TableCell>{doc.contraparte ?? '—'}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(doc.valor_total)}</TableCell>
            <TableCell><span title={doc.erro_mensagem ?? ''}><ErpStatusBadge status={doc.status} label={STATUS_LABEL[doc.status] ?? doc.status.replaceAll('_', ' ')} tone={STATUS_TONE[doc.status] ?? 'default'} /></span></TableCell>
            <TableCell className="text-right"><ErpRowActions items={[
              { label: 'Abrir na tela de origem', onClick: () => router.push(screenOf(doc)) },
              ...files(doc).map(([name, url]) => ({ label: `Baixar ${name}`, onClick: () => download(url) })),
              doc.modo_operacao === 'real' && doc.direcao === 'saida' && ['emitida', 'cancelada'].includes(doc.status) && { label: 'Enviar por e-mail', onClick: () => void email(doc) },
            ]} /></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    <ErpListPagination page={page} count={records.length} total={total} hasMore={page * 50 < total} loading={loading} onPage={setPage} />
    {batch ? <BatchDialog onClose={() => setBatch(false)} onDone={() => void load()} /> : null}
  </div>
}

function BatchDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [sales, setSales] = useState<Eligible[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [modelo, setModelo] = useState<55 | 65>(55)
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
    <DialogHeader><DialogTitle>Emitir NF-e em lote</DialogTitle></DialogHeader>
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
