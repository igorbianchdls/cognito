'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpSubTabs } from '@/products/erp/frontend/layout/ErpSubTabs'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { listKpiCards, type KpiValues } from '@/products/erp/shared/listKpis'

type CostCenter = { id: string; codigo: string; nome: string; status: string }

/** Centros de custo: lista com Ativos, Inativos e Todos; criar, editar e ativar/inativar. */
export function CostCentersPage() {
  const canManage = useErpAccess().can('erp.cadastros.gerenciar')
  const [query, setQuery] = useState('')
  const [kpi, setKpi] = useState('todos')
  const [kpis, setKpis] = useState<KpiValues | null>(null)
  const [records, setRecords] = useState<CostCenter[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<CostCenter | null>(null)
  const [form, setForm] = useState({ nome: '', codigo: '', status: 'ativo' })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '50' })
      if (query) params.set('query', query)
      if (kpi !== 'todos') params.set('filter.kpi', kpi)
      const body = await parseErpResponse<{ records: CostCenter[]; total: number; kpis?: KpiValues }>(await fetch(`/api/erp/centros-custo?${params}`, { cache: 'no-store' }))
      setRecords(body.records); setTotal(body.total); setKpis(body.kpis ?? null)
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar os centros de custo.') }
    finally { setLoading(false) }
  }, [kpi, page, query])
  useEffect(() => { void load() }, [load])

  const open = (record: CostCenter | null) => { setEditing(record ?? { id: '', codigo: '', nome: '', status: 'ativo' }); setForm({ nome: record?.nome ?? '', codigo: record?.codigo ?? '', status: record?.status ?? 'ativo' }) }
  const save = async (values = form, target = editing) => {
    if (!target || saving) return
    setSaving(true); setError('')
    try {
      await parseErpResponse(await fetch(target.id ? `/api/erp/centros-custo/${target.id}` : '/api/erp/centros-custo', {
        method: target.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: { nome: values.nome, ...(values.codigo ? { codigo: values.codigo } : {}), status: values.status } }),
      }))
      setEditing(null); await load()
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar o centro de custo.') }
    finally { setSaving(false) }
  }

  return <div className="flex min-h-full flex-col bg-white">
    <ErpWorkspaceHeader section="Cadastros" title="Centros de custo" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={canManage ? [{ label: 'Novo centro de custo', primary: true, icon: <Plus className="size-4" />, onClick: () => open(null) }] : []} />
    <ErpSubTabs />
    <ErpFilterBar><ErpSearchField label="Pesquisar" value={query} onChange={value => { setQuery(value); setPage(1) }} placeholder="Nome ou código" /></ErpFilterBar>
    <ErpKpiCards countOnly loading={!kpis} activeId={kpi} onSelect={id => { setKpi(id); setPage(1) }}
      cards={listKpiCards('itens', kpis).map(card => ({ ...card, label: card.id === 'ativos' ? 'Ativos' : card.label, value: String(card.count) }))} />
    {error ? <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700 md:mx-8 lg:mx-10">{error}</div> : null}
    <div className="min-h-[300px] flex-1 overflow-x-auto">
      <Table className="erp-workspace-table min-w-[640px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Código</TableHead><TableHead>Nome</TableHead><TableHead>Situação</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
        <TableBody>{loading ? <TableRow><TableCell colSpan={4} className="h-32 text-center text-[#777]"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={4}><ErpEmptyState /></TableCell></TableRow>
          : records.map(record => <TableRow key={record.id}>
            <TableCell>{record.codigo || '—'}</TableCell>
            <TableCell className="font-medium text-[#252525]">{record.nome}</TableCell>
            <TableCell><ErpStatusBadge status={record.status} /></TableCell>
            <TableCell className="text-right">{canManage ? <ErpRowActions items={[
              { label: 'Editar', onClick: () => open(record) },
              { label: record.status === 'ativo' ? 'Inativar' : 'Ativar', disabled: saving, onClick: () => void save({ nome: record.nome, codigo: record.codigo, status: record.status === 'ativo' ? 'inativo' : 'ativo' }, record) },
            ]} /> : null}</TableCell>
          </TableRow>)}</TableBody>
      </Table>
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={total} onPageChange={setPage} /></div>
    </div>
    <Dialog open={Boolean(editing)} onOpenChange={next => { if (!next) setEditing(null) }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{editing?.id ? 'Editar centro de custo' : 'Novo centro de custo'}</DialogTitle></DialogHeader>
        <div className="grid gap-4 py-2">
          <label className="grid gap-2"><span className="text-sm font-medium leading-none">Nome</span><Input value={form.nome} onChange={event => setForm(current => ({ ...current, nome: event.target.value }))} autoFocus /></label>
          <label className="grid gap-2"><span className="text-sm font-medium leading-none">Código</span><Input value={form.codigo} onChange={event => setForm(current => ({ ...current, codigo: event.target.value }))} /></label>
          <label className="grid gap-2"><span className="text-sm font-medium leading-none">Situação</span><select className="erp-select" value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value }))}><option value="ativo">Ativo</option><option value="inativo">Inativo</option></select></label>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button><Button disabled={saving || !form.nome.trim()} onClick={() => void save()}>Salvar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
