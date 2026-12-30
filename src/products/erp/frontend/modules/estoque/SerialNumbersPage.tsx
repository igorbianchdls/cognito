'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'

import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpSearchField, ErpSelectionAction, ErpSelectionBar } from '@/products/erp/frontend/components/ErpListControls'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { DialogActions, DialogError, ErrorBanner, Field, dateLabel, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'

type Serial = { id: string; produto: string; numero: string; status: string; local: string | null; venda_id: string | null; venda_numero: string | null; compra_numero: string | null
  entrada_em: string; saida_em: string | null; observacao: string | null }
type Product = { id: string; nome: string; saldo: number; com_numero: number; sem_numero: number }
type Result = { records: Serial[]; produtos: Product[] }
type Sale = { id: string; numero?: string; cliente?: string; status?: string }
const STATUS: Record<string, { label: string; tone: 'success' | 'default' | 'warning' }> = {
  em_estoque: { label: 'Em estoque', tone: 'success' }, vendido: { label: 'Vendido', tone: 'default' }, baixado: { label: 'Baixado', tone: 'warning' },
}

// Números de série: cada unidade com o seu número, de que entrada veio e em que venda saiu.
export function SerialNumbersPage() {
  const [status, setStatus] = useState('em_estoque')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [registering, setRegistering] = useState(false)
  const [moving, setMoving] = useState<'vender' | 'baixar' | 'voltar_estoque' | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null); setSelected([])
    try { setData(await erpJson<Result>(`/api/erp/estoque/series?${new URLSearchParams({ status, ...(query.trim() ? { q: query.trim() } : {}) })}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar os números de série.')) }
    finally { setLoading(false) }
  }, [status, query])
  useEffect(() => { const timer = setTimeout(() => void load(), 250); return () => clearTimeout(timer) }, [load])
  const pending = (data?.produtos ?? []).filter(product => product.sem_numero > 0)
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Estoque" title="Números de série" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: 'Cadastrar números', primary: true, icon: <Plus className="size-4" />, onClick: () => setRegistering(true), disabled: !data?.produtos.length }]} />
    <ErpFilterBar><ErpSearchField value={query} onChange={setQuery} label="Pesquisar números" placeholder="Número ou produto" /></ErpFilterBar>
    <ErpKpiCards countOnly activeId={status} onSelect={setStatus} loading={loading && !data} cards={[
      { id: 'em_estoque', label: 'Em estoque', value: '', count: status === 'em_estoque' ? data?.records.length ?? 0 : 0, tone: 'success' },
      { id: 'vendido', label: 'Vendidos', value: '', count: status === 'vendido' ? data?.records.length ?? 0 : 0 },
      { id: 'baixado', label: 'Baixados', value: '', count: status === 'baixado' ? data?.records.length ?? 0 : 0, tone: 'warning' },
      { id: 'todos', label: 'Todos', value: '', count: status === 'todos' ? data?.records.length ?? 0 : 0 },
    ]} />
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">Ligue “Controlar número de série” no cadastro do produto. Na entrada (compra ou movimentação) informe os números; na saída, eles ficam ligados à venda. Unidades que já estavam no estoque são cadastradas aqui.
      {pending.length ? <strong className="ml-1 font-medium text-[#8a5a00]">Sem número: {pending.map(product => `${product.nome} (${product.sem_numero})`).join(', ')}.</strong> : null}</p>
    <ErrorBanner error={error} />
    {selected.length ? <ErpSelectionBar count={selected.length}>
      {status === 'em_estoque' ? <><ErpSelectionAction onClick={() => setMoving('vender')}>Ligar a uma venda</ErpSelectionAction><ErpSelectionAction onClick={() => setMoving('baixar')}>Dar baixa</ErpSelectionAction></>
        : <ErpSelectionAction onClick={() => setMoving('voltar_estoque')}>Voltar ao estoque</ErpSelectionAction>}
    </ErpSelectionBar> : null}
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[900px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="w-10" /><TableHead className="erp-table-identity-heading">Número</TableHead><TableHead>Produto</TableHead><TableHead>Entrada</TableHead><TableHead>Saída</TableHead><TableHead>Situação</TableHead></TableRow></TableHeader>
      <TableBody>
        {loading && !data ? <TableRow><TableCell colSpan={6} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !data?.records.length ? <TableRow><TableCell colSpan={6}><ErpEmptyState title="Nenhum número de série" description={data?.produtos.length ? undefined : 'Nenhum produto controla número de série.'} /></TableCell></TableRow>
          : data.records.map(row => <TableRow key={row.id}>
            <TableCell><Checkbox aria-label={`Selecionar ${row.numero}`} disabled={status === 'todos'} checked={selected.includes(row.id)} onCheckedChange={() => toggle(row.id)} /></TableCell>
            <TableCell className="font-mono text-sm font-medium">{row.numero}</TableCell>
            <TableCell>{row.produto}</TableCell>
            <TableCell>{dateLabel(row.entrada_em)}{row.compra_numero ? <span className="ml-1 text-xs text-gray-500">compra {row.compra_numero}</span> : null}{row.local ? <span className="ml-1 text-xs text-gray-500">· {row.local}</span> : null}</TableCell>
            <TableCell>{row.saida_em ? dateLabel(row.saida_em) : '—'}{row.venda_numero ? <span className="ml-1 text-xs text-gray-500">venda {row.venda_numero}</span> : null}{row.observacao ? <div className="text-xs text-gray-500">{row.observacao}</div> : null}</TableCell>
            <TableCell><ErpStatusBadge status={row.status} label={STATUS[row.status]?.label} tone={STATUS[row.status]?.tone} /></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    {registering && data ? <RegisterDialog products={data.produtos} onClose={() => setRegistering(false)} onDone={() => { setRegistering(false); void load() }} /> : null}
    {moving ? <MoveDialog action={moving} ids={selected} onClose={() => setMoving(null)} onDone={() => { setMoving(null); void load() }} /> : null}
  </div>
}

function RegisterDialog({ products, onClose, onDone }: { products: Product[]; onClose: () => void; onDone: () => void }) {
  const [product, setProduct] = useState(products.find(item => item.sem_numero > 0)?.id ?? products[0]?.id ?? '')
  const [numbers, setNumbers] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = [...new Set(numbers.split(/[\n,;]+/).map(item => item.trim()).filter(Boolean))]
  const current = products.find(item => item.id === product)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/estoque/series', { method: 'POST', body: { produto_id: Number(product), numeros: list } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível cadastrar os números.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Cadastrar números de série</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <Field label="Produto"><ErpChoice label="Produto" value={product} onChange={setProduct} options={products.map(item => [item.id, `${item.nome} · ${item.sem_numero} sem número`] as [string, string])} /></Field>
      <Field label={`Números (${list.length})`}><textarea className={`${inputClass} h-32 py-2 font-mono`} value={numbers} onChange={event => setNumbers(event.target.value)} placeholder="Um por linha ou separados por vírgula" /></Field>
      <p className="text-xs text-gray-500">Para unidades que já estão no estoque{current ? ` (${current.sem_numero} sem número)` : ''}. Unidades novas recebem o número na entrada.</p>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Cadastrar" disabled={!product || !list.length} />
  </DialogContent></Dialog>
}

function MoveDialog({ action, ids, onClose, onDone }: { action: 'vender' | 'baixar' | 'voltar_estoque'; ids: string[]; onClose: () => void; onDone: () => void }) {
  const [sales, setSales] = useState<Array<[string, string]>>([])
  const [sale, setSale] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (action !== 'vender') return
    erpJson<{ records: Sale[] }>('/api/erp/vendas?pageSize=100&filter.tipo_documento=venda').then(result => setSales(result.records.filter(item => item.status === 'confirmada')
      .map(item => [String(item.id), `${item.numero ?? item.id} · ${item.cliente ?? ''}`] as [string, string]))).catch(() => undefined)
  }, [action])
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/estoque/series/movimentar', { method: 'POST', body: { ids: ids.map(Number), acao: action, ...(sale ? { venda_id: Number(sale) } : {}), ...(note.trim() ? { observacao: note.trim() } : {}) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível alterar os números.')) }
    finally { setSaving(false) }
  }
  const title = action === 'vender' ? 'Ligar a uma venda' : action === 'baixar' ? 'Dar baixa' : 'Voltar ao estoque'
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{title} ({ids.length})</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      {action === 'vender' ? <Field label="Venda confirmada"><ErpChoice label="Venda" value={sale} onChange={setSale} options={sales} emptyLabel={sales.length ? 'Escolha' : 'Carregando vendas…'} /></Field> : null}
      <Field label={action === 'baixar' ? 'Motivo (perda, garantia, troca)' : 'Observação (opcional)'}><input className={inputClass} maxLength={300} value={note} onChange={event => setNote(event.target.value)} /></Field>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label={title} disabled={(action === 'vender' && !sale) || (action === 'baixar' && note.trim().length < 3)} />
  </DialogContent></Dialog>
}
