'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpFilterField, ErpRowActions, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import { DialogActions, DialogError, ErrorBanner, Field, NativeSelect, currency, erpJson, errorMessage, inputClass, toNumber, type Option } from './commercialUi'

type Goal = { mes: string; vendedor: string; vendedor_id?: string | null; meta: string; realizado: string; atingimento_percentual: string | null }
type GoalDraft = { mes: string; vendedor_id: string; valor: string }
const GOAL_CARDS = [
  { id: 'atingidas', label: 'Atingidas', tone: 'success' },
  { id: 'abaixo', label: 'Abaixo da meta', tone: 'warning' },
  { id: 'todas', label: 'Todas', tone: 'info' },
] as const
const reached = (goal: Goal) => Number(goal.atingimento_percentual || 0) >= 100

// Metas de venda por mês (da empresa ou por vendedor) e atingimento pelas vendas confirmadas (Fase 2E).
// O ano inteiro vem de uma vez (no máximo 12 meses por vendedor), então cartões e filtros são calculados aqui sobre a lista completa.
export function SalesGoalsPage() {
  const [year, setYear] = useState(erpClientToday().slice(0, 4))
  const [seller, setSeller] = useState('')
  const [kpi, setKpi] = useState<'atingidas' | 'abaixo' | 'todas'>('todas')
  const [records, setRecords] = useState<Goal[]>([])
  const [sellers, setSellers] = useState<Option[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<GoalDraft | null>(null)

  const confirmAction = useErpConfirmation()
  async function remove(goal: Goal) {
    if (!(await confirmAction({ title: 'Apagar meta', description: 'A meta deste mês deixa de aparecer aqui e no CRM. As vendas não mudam.', details: `${goal.vendedor} · ${goal.mes.slice(5)}/${goal.mes.slice(0, 4)} · ${currency(goal.meta)}`, confirmLabel: 'Apagar meta', destructive: true }))) return
    try { await erpJson('/api/erp/metas-vendas', { method: 'POST', body: { values: { mes: goal.mes.slice(0, 7), vendedor_id: goal.vendedor_id ? Number(goal.vendedor_id) : null, valor: null } } }); await load() }
    catch (removeError) { setError(errorMessage(removeError, 'Não foi possível apagar a meta.')) }
  }

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const [goals, catalogs] = await Promise.all([
        erpJson<{ records: Goal[] }>(`/api/erp/metas-vendas?inicio=${year}-01-01&fim=${year}-12-31`),
        erpJson<{ responsibles: Option[] }>('/api/erp/vendas/catalogos'),
      ])
      setRecords(goals.records); setSellers(catalogs.responsibles)
    } catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as metas.')) }
    finally { setLoading(false) }
  }, [year])
  useEffect(() => { void load() }, [load])
  const bySeller = useMemo(() => records.filter(goal => !seller || goal.vendedor === seller), [records, seller])
  const visible = bySeller.filter(goal => kpi === 'todas' || (kpi === 'atingidas') === reached(goal))
  const sellerNames = [...new Set(records.map(goal => goal.vendedor))].map(name => [name, name] as [string, string])

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Vendas" title="Metas de venda" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: 'Definir meta', primary: true, icon: <Plus className="size-4" />, onClick: () => setOpen({ mes: erpClientToday().slice(0, 7), vendedor_id: '', valor: '' }) }]} />
    <ErpFilterBar>
      <ErpFilterField label="Ano"><div className="erp-period">
        <button type="button" className="erp-period-arrow" aria-label="Ano anterior" onClick={() => setYear(String(Number(year) - 1))}><ChevronLeft className="size-4" /></button>
        <span className="erp-period-month">{year}</span>
        <button type="button" className="erp-period-arrow" aria-label="Próximo ano" onClick={() => setYear(String(Number(year) + 1))}><ChevronRight className="size-4" /></button>
      </div></ErpFilterField>
      <ErpSelectField label="Vendedor" value={seller} options={sellerNames} onChange={setSeller} allLabel="Todos" />
    </ErpFilterBar>
    <ErpKpiCards countOnly loading={loading} activeId={kpi} noun={['meta', 'metas']} onSelect={id => setKpi(id as typeof kpi)}
      cards={GOAL_CARDS.map(card => { const count = card.id === 'todas' ? bySeller.length : bySeller.filter(goal => (card.id === 'atingidas') === reached(goal)).length; return { ...card, count, amount: 0, value: count.toLocaleString('pt-BR') } })} />
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[760px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Mês</TableHead><TableHead className="erp-table-identity-heading">Vendedor</TableHead><TableHead className="text-right">Meta</TableHead><TableHead className="text-right">Realizado</TableHead><TableHead className="w-64">Atingimento</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={6} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : visible.length === 0 ? <TableRow><TableCell colSpan={6}><ErpEmptyState title={records.length ? 'Nenhum resultado encontrado' : `Nenhuma meta em ${year}`} description={records.length ? undefined : 'Defina a meta do mês da empresa ou de cada vendedor.'} /></TableCell></TableRow>
          : visible.map(row => { const pct = Number(row.atingimento_percentual || 0)
            return <TableRow key={`${row.mes}-${row.vendedor}`}>
              <TableCell>{row.mes.slice(5)}/{row.mes.slice(0, 4)}</TableCell><TableCell className="font-medium">{row.vendedor}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(row.meta)}</TableCell><TableCell className="text-right tabular-nums">{currency(row.realizado)}</TableCell>
              <TableCell><div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded bg-gray-100"><div className={`h-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-[#c9f20a]'}`} style={{ width: `${Math.min(100, pct)}%` }} /></div><span className="w-14 text-right text-sm tabular-nums">{pct.toLocaleString('pt-BR')}%</span></div></TableCell>
              <TableCell className="text-right"><ErpRowActions items={[{ label: 'Alterar meta', onClick: () => setOpen({ mes: row.mes.slice(0, 7), vendedor_id: row.vendedor_id ?? '', valor: String(Number(row.meta)) }) }, { label: 'Apagar meta', destructive: true, onClick: () => void remove(row) }]} /></TableCell>
            </TableRow> })}
      </TableBody></Table></div>
    {open ? <GoalDialog initial={open} sellers={sellers} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load() }} /> : null}
  </div>
}

function GoalDialog({ initial, sellers, onClose, onSaved }: { initial: GoalDraft; sellers: Option[]; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/metas-vendas', { method: 'POST', body: { values: { mes: values.mes, vendedor_id: values.vendedor_id ? Number(values.vendedor_id) : null, valor: toNumber(values.valor) } } }); onSaved() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar a meta.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Definir meta de venda</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <Field label="Mês"><input type="month" className={inputClass} value={values.mes} onChange={event => setValues(current => ({ ...current, mes: event.target.value }))} /></Field>
      <Field label="Vendedor"><NativeSelect label="Vendedor" value={values.vendedor_id} onChange={vendedor_id => setValues(current => ({ ...current, vendedor_id }))} options={sellers} placeholder="Empresa (todos os vendedores)" /></Field>
      <Field label="Meta (R$)"><input className={inputClass} inputMode="decimal" value={values.valor} onChange={event => setValues(current => ({ ...current, valor: event.target.value }))} /></Field>
      <p className="text-xs text-gray-500">Se já houver meta no mês para o mesmo vendedor, ela é substituída.</p>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar meta" disabled={!values.mes || !(Number(toNumber(values.valor)) > 0)} />
  </DialogContent></Dialog>
}
