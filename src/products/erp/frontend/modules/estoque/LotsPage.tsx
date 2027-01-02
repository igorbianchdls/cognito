'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpDateField } from '@/products/erp/frontend/components/ErpDateField'
import { DialogActions, DialogError, ErrorBanner, Field, dateLabel, erpJson, errorMessage, inputClass, toNumber } from '../vendas/commercialUi'

type Lot = { id: string; produto_id: string; produto: string; codigo: string | null; unidade: string | null; local: string | null; lote: string; validade: string | null
  quantidade: number; dias_para_vencer: number | null; situacao: 'vencido' | 'vencendo' | 'ok' | 'sem_lote' | 'sem_validade' }
type Result = { records: Lot[]; resumo: { vencidos: number; vencendo: number; sem_lote: number; total: number } }
type History = { id: string; quantidade: number; motivo: string | null; tipo: string | null; origem_tipo: string | null; origem_id: string | null; data: string | null; criado_em: string }
const SITUATION: Record<string, { label: string; tone: 'danger' | 'warning' | 'success' | 'default' }> = {
  vencido: { label: 'Vencido', tone: 'danger' }, vencendo: { label: 'Vence logo', tone: 'warning' }, ok: { label: 'No prazo', tone: 'success' },
  sem_lote: { label: 'Sem lote', tone: 'default' }, sem_validade: { label: 'Sem validade', tone: 'default' },
}
const ORIGIN: Record<string, string> = { compra: 'Compra', venda: 'Venda', ordem_servico: 'Ordem de serviço', manual: 'Manual', transferencia: 'Transferência', inventario: 'Inventário', documento_estoque: 'Documento' }
const qty = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

// Lotes e validade: saldo por lote e local, avisos de vencimento e identificação do que entrou sem lote.
export function LotsPage() {
  const [situation, setSituation] = useState('todos')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [identifying, setIdentifying] = useState<Lot | null>(null)
  const [validity, setValidity] = useState<Lot | null>(null)
  const [history, setHistory] = useState<{ lot: Lot; rows: History[] } | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await erpJson<Result>(`/api/erp/estoque/lotes?${new URLSearchParams({ situacao: situation, ...(query.trim() ? { q: query.trim() } : {}) })}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar os lotes.')) }
    finally { setLoading(false) }
  }, [situation, query])
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer) }, [load])
  async function openHistory(lot: Lot) {
    try { setHistory({ lot, rows: (await erpJson<{ records: History[] }>(`/api/erp/estoque/lotes/${lot.id}/historico`)).records }) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar o histórico do lote.')) }
  }
  const summary = data?.resumo

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Estoque" title="Lotes e validade" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpFilterBar><ErpSearchField value={query} onChange={setQuery} label="Pesquisar lotes" placeholder="Produto, código ou lote" /></ErpFilterBar>
    <ErpKpiCards countOnly activeId={situation} onSelect={setSituation} loading={loading && !data} cards={[
      { id: 'vencidos', label: 'Vencidos', value: '', count: summary?.vencidos ?? 0, tone: 'danger' },
      { id: 'vencendo', label: 'Vencem logo', value: '', count: summary?.vencendo ?? 0, tone: 'warning' },
      { id: 'sem_lote', label: 'Sem lote identificado', value: '', count: summary?.sem_lote ?? 0, tone: 'info' },
      { id: 'todos', label: 'Todos os lotes', value: '', count: summary?.total ?? 0 },
    ]} />
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">Ligue “Controlar lote e validade” no cadastro do produto. Entradas levam o lote (compra, movimentação manual); as saídas usam o vencimento mais próximo. O saldo que existia antes, ou que entrou sem lote, fica em SEM LOTE: use “Identificar lote”.</p>
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[900px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Produto</TableHead><TableHead>Lote</TableHead><TableHead>Local</TableHead><TableHead>Validade</TableHead><TableHead className="text-right">Quantidade</TableHead><TableHead>Situação</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading && !data ? <TableRow><TableCell colSpan={7} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !data?.records.length ? <TableRow><TableCell colSpan={7}><ErpEmptyState title="Nenhum lote" description="Os lotes aparecem quando um produto com controle de lote tem saldo." /></TableCell></TableRow>
          : data.records.map(lot => <TableRow key={lot.id}>
            <TableCell className="font-medium">{lot.produto}{lot.codigo ? <span className="ml-1 text-xs text-gray-500">{lot.codigo}</span> : null}</TableCell>
            <TableCell>{lot.lote}</TableCell>
            <TableCell>{lot.local ?? '—'}</TableCell>
            <TableCell>{dateLabel(lot.validade)}{lot.dias_para_vencer != null ? <span className="ml-1 text-xs text-gray-500">({lot.dias_para_vencer < 0 ? `venceu há ${-lot.dias_para_vencer} d` : `${lot.dias_para_vencer} d`})</span> : null}</TableCell>
            <TableCell className={`text-right tabular-nums ${lot.quantidade < 0 ? 'text-red-600' : ''}`}>{qty(lot.quantidade)} {lot.unidade ?? ''}</TableCell>
            <TableCell><ErpStatusBadge status={lot.situacao} label={SITUATION[lot.situacao].label} tone={SITUATION[lot.situacao].tone} /></TableCell>
            <TableCell className="text-right"><ErpRowActions items={[
              lot.quantidade > 0 && { label: lot.lote === 'SEM LOTE' ? 'Identificar lote' : 'Passar para outro lote', onClick: () => setIdentifying(lot) },
              lot.lote !== 'SEM LOTE' && { label: 'Alterar validade', onClick: () => setValidity(lot) },
              { label: 'Ver movimentos', onClick: () => void openHistory(lot) },
            ]} /></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    {identifying ? <IdentifyDialog lot={identifying} onClose={() => setIdentifying(null)} onDone={() => { setIdentifying(null); void load() }} /> : null}
    {validity ? <ValidityDialog lot={validity} onClose={() => setValidity(null)} onDone={() => { setValidity(null); void load() }} /> : null}
    {history ? <Dialog open onOpenChange={value => { if (!value) setHistory(null) }}><DialogContent className="max-w-2xl">
      <DialogHeader><DialogTitle>Movimentos do lote {history.lot.lote} · {history.lot.produto}</DialogTitle></DialogHeader>
      <Table><TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Origem</TableHead><TableHead className="text-right">Quantidade</TableHead></TableRow></TableHeader>
        <TableBody>{history.rows.map(row => <TableRow key={row.id}>
          <TableCell>{dateLabel(row.data ?? row.criado_em)}</TableCell>
          <TableCell>{row.origem_tipo ? `${ORIGIN[row.origem_tipo] ?? row.origem_tipo}${row.origem_id ? ` nº ${row.origem_id}` : ''}` : row.motivo === 'reclassificação' ? 'Identificação de lote' : (row.motivo ?? '—')}</TableCell>
          <TableCell className={`text-right tabular-nums ${row.quantidade < 0 ? 'text-red-600' : 'text-green-700'}`}>{row.quantidade > 0 ? '+' : ''}{qty(row.quantidade)}</TableCell>
        </TableRow>)}</TableBody></Table>
    </DialogContent></Dialog> : null}
  </div>
}

function IdentifyDialog({ lot, onClose, onDone }: { lot: Lot; onClose: () => void; onDone: () => void }) {
  const [target, setTarget] = useState('')
  const [validade, setValidade] = useState('')
  const [quantity, setQuantity] = useState(String(lot.quantidade).replace('.', ','))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/estoque/lotes', { method: 'POST', body: { lote_id: Number(lot.id), lote_destino: target.trim(), validade: validade || null, quantidade: toNumber(quantity) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível identificar o lote.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{lot.lote === 'SEM LOTE' ? 'Identificar lote' : 'Passar para outro lote'}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <p className="text-sm text-gray-600">{lot.produto} · {lot.local ?? ''} · {lot.lote}: {qty(lot.quantidade)} {lot.unidade ?? ''}. O saldo do produto não muda.</p>
      <Field label="Lote"><input className={inputClass} maxLength={60} value={target} onChange={event => setTarget(event.target.value)} placeholder="Número do lote" /></Field>
      <Field label="Validade"><ErpDateField label="Validade" clearable value={validade} onChange={setValidade} placeholder="Se tiver" /></Field>
      <Field label="Quantidade"><input className={inputClass} inputMode="decimal" value={quantity} onChange={event => setQuantity(event.target.value)} /></Field>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar" disabled={!target.trim() || !(Number(toNumber(quantity)) > 0)} />
  </DialogContent></Dialog>
}

function ValidityDialog({ lot, onClose, onDone }: { lot: Lot; onClose: () => void; onDone: () => void }) {
  const [validade, setValidade] = useState(lot.validade ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson(`/api/erp/estoque/lotes/${lot.id}`, { method: 'PATCH', body: { validade: validade || null } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível alterar a validade.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Validade do lote {lot.lote}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2"><Field label="Validade"><ErpDateField label="Validade" clearable value={validade} onChange={setValidade} /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar" />
  </DialogContent></Dialog>
}
