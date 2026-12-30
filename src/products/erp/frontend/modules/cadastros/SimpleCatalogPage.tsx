'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpSubTabs } from '@/products/erp/frontend/layout/ErpSubTabs'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSearchField, ErpSegmentedField } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'

type CatalogRecord = { id: string; nome: string; abreviacao?: string; produtos: number; status: string }
type CatalogConfig = {
  title: string; singular: string; endpoint: string; newLabel: string; searchPlaceholder: string
  /** Unidades têm abreviação (o que o produto guarda); marcas só nome. */
  withAbbreviation: boolean; emptyTitle: string; emptyDescription: string
}

const UNITS: CatalogConfig = {
  title: 'Unidades de medida', singular: 'unidade de medida', endpoint: '/api/erp/unidades-medida', newLabel: 'Nova unidade de medida',
  searchPlaceholder: 'Nome ou abreviação', withAbbreviation: true,
  emptyTitle: 'Nenhuma unidade de medida', emptyDescription: 'Cadastre as unidades que os produtos usam (UN, KG, CX).',
}
const BRANDS: CatalogConfig = {
  title: 'Marcas', singular: 'marca', endpoint: '/api/erp/marcas', newLabel: 'Nova marca', searchPlaceholder: 'Nome da marca', withAbbreviation: false,
  emptyTitle: 'Nenhuma marca', emptyDescription: 'Cadastre as marcas para escolher no cadastro do produto.',
}

export function UnitsPage() { return <SimpleCatalogPage config={UNITS} /> }
export function BrandsPage() { return <SimpleCatalogPage config={BRANDS} /> }

/** Lista simples de cadastro (sem cartões): pesquisa, situação, criar, editar e ativar/inativar. */
function SimpleCatalogPage({ config }: { config: CatalogConfig }) {
  const canManage = useErpAccess().can('erp.cadastros.gerenciar')
  const [query, setQuery] = useState('')
  const [situation, setSituation] = useState<'ativo' | 'inativo' | ''>('ativo')
  const [records, setRecords] = useState<CatalogRecord[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<CatalogRecord | null>(null)
  const [form, setForm] = useState({ nome: '', abreviacao: '', status: 'ativo' })
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '50' })
      if (query) params.set('query', query)
      if (situation) params.set('filter.status', situation)
      const body = await parseErpResponse<{ records: CatalogRecord[]; total: number }>(await fetch(`${config.endpoint}?${params}`, { cache: 'no-store' }))
      setRecords(body.records); setTotal(body.total)
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : `Não foi possível carregar ${config.title.toLowerCase()}.`) }
    finally { setLoading(false) }
  }, [config, page, query, situation])
  useEffect(() => { void load() }, [load])

  const open = (record: CatalogRecord | null) => {
    setError('')
    setEditing(record ?? { id: '', nome: '', abreviacao: '', produtos: 0, status: 'ativo' })
    setForm({ nome: record?.nome ?? '', abreviacao: record?.abreviacao ?? '', status: record?.status ?? 'ativo' })
  }
  const save = async (values = form, target = editing, keepOpen = false) => {
    if (!target || saving) return
    setSaving(true); setError('')
    try {
      await parseErpResponse(await fetch(target.id ? `${config.endpoint}/${target.id}` : config.endpoint, {
        method: target.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: { nome: values.nome, ...(config.withAbbreviation ? { abreviacao: values.abreviacao.toUpperCase() } : {}), status: values.status } }),
      }))
      if (keepOpen) open(null); else setEditing(null)
      await load()
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : `Não foi possível salvar a ${config.singular}.`) }
    finally { setSaving(false) }
  }
  const valid = form.nome.trim() && (!config.withAbbreviation || /^[A-Za-z0-9]{1,12}$/.test(form.abreviacao.trim()))
  const columns = config.withAbbreviation ? 5 : 4

  return <div className="flex min-h-full flex-col bg-white">
    <ErpWorkspaceHeader section="Cadastros" title={config.title} menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={canManage ? [{ label: config.newLabel, primary: true, icon: <Plus className="size-4" />, onClick: () => open(null) }] : []} />
    <ErpSubTabs />
    <ErpFilterBar>
      <ErpSearchField label="Pesquisar" value={query} onChange={value => { setQuery(value); setPage(1) }} placeholder={config.searchPlaceholder} />
      <ErpSegmentedField label="Situação" value={situation} options={[['ativo', 'Ativas'], ['inativo', 'Inativas'], ['', 'Todas']]} onChange={value => { setSituation(value); setPage(1) }} />
    </ErpFilterBar>
    {error && !editing ? <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700 md:mx-8 lg:mx-10">{error}</div> : null}
    <div className="min-h-[300px] flex-1 overflow-x-auto">
      <Table className="erp-workspace-table min-w-[640px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
          <TableHead className="erp-table-identity-heading">{config.withAbbreviation ? 'Unidade de medida' : 'Marca'}</TableHead>
          {config.withAbbreviation ? <TableHead>Abreviação</TableHead> : null}
          <TableHead className="text-right">Produtos</TableHead><TableHead>Situação</TableHead><TableHead className="w-28" />
        </TableRow></TableHeader>
        <TableBody>{loading ? <TableRow><TableCell colSpan={columns} className="h-32 text-center text-[#777]"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={columns}>{query || situation !== 'ativo' ? <ErpEmptyState /> : <ErpEmptyState title={config.emptyTitle} description={config.emptyDescription} />}</TableCell></TableRow>
          : records.map(record => <TableRow key={record.id}>
            <TableCell className="font-medium text-[#252525]">{record.nome}</TableCell>
            {config.withAbbreviation ? <TableCell className="font-mono text-[13px]">{record.abreviacao}</TableCell> : null}
            <TableCell className="text-right tabular-nums">{record.produtos}</TableCell>
            <TableCell><ErpStatusBadge status={record.status} /></TableCell>
            <TableCell className="text-right">{canManage ? <ErpRowActions items={[
              { label: 'Editar', onClick: () => open(record) },
              { label: record.status === 'ativo' ? 'Inativar' : 'Ativar', disabled: saving, onClick: () => void save({ nome: record.nome, abreviacao: record.abreviacao ?? '', status: record.status === 'ativo' ? 'inativo' : 'ativo' }, record) },
            ]} /> : null}</TableCell>
          </TableRow>)}</TableBody>
      </Table>
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={total} onPageChange={setPage} /></div>
    </div>
    <Dialog open={Boolean(editing)} onOpenChange={next => { if (!next) setEditing(null) }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{editing?.id ? `Editar ${config.singular}` : config.newLabel}</DialogTitle></DialogHeader>
        <div className="grid gap-4 py-2">
          <label className="grid gap-2"><span className="text-sm font-medium leading-none">Nome</span><Input value={form.nome} placeholder={config.withAbbreviation ? 'Quilograma' : ''} onChange={event => setForm(current => ({ ...current, nome: event.target.value }))} autoFocus /></label>
          {config.withAbbreviation ? <div className="grid gap-2"><Label>Abreviação</Label>
            <Input value={form.abreviacao} placeholder="KG" maxLength={12} onChange={event => setForm(current => ({ ...current, abreviacao: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} />
            <p className="text-[12px] text-[#777]">É o que aparece no produto, nas compras e nas notas. Até 12 letras ou números.{editing?.produtos ? ' Em uso por produtos: só o nome pode mudar.' : ''}</p>
          </div> : null}
          {editing?.id ? <div className="grid gap-2"><Label>Situação</Label><select className="erp-select" value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value }))}><option value="ativo">Ativa</option><option value="inativo">Inativa</option></select></div> : null}
          {error ? <p role="alert" className="text-[13px] text-rose-700">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
          {editing?.id ? null : <Button variant="outline" disabled={saving || !valid} onClick={() => void save(form, editing, true)}>Salvar e criar outra</Button>}
          <Button disabled={saving || !valid} onClick={() => void save()}>Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
