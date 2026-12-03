'use client'

import { ContractForm } from '@/products/erp/frontend/modules/vendas/ContractForm'
import { ErpContractDetails } from './ErpContractDetails'
import { ErpStockCountEditor } from './ErpStockCountEditor'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'
import { StockMovementForm } from '@/products/erp/frontend/modules/estoque/StockMovementForm'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Download, Loader2, Play, Plus, RefreshCw, Search, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { ErpRecordIdentity } from './ErpRecordIdentity'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpStatusBadge'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { ErpKpiCards, ErpStatusBadge as WorkspaceStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpRowActions, ErpFilterBar, ErpTotalsFooter, ErpMonthField, ErpSearchField, appendFilterParams, monthBounds, type ErpAction, type ErpFilterValues, type ErpMoreFilter } from '@/products/erp/frontend/components/ErpListControls'
import { listKpiCards, type KpiValues, type ListKpiKind } from '@/products/erp/shared/listKpis'
import { erpClientMonthStart } from '@/products/erp/frontend/services/erpTimeZone'
import { useRouter, useSearchParams } from 'next/navigation'
import { ERP_NAVIGATION, getErpSection } from '@/products/erp/shared/navigation'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import type { ErpOperationConfig, ErpOperationField } from '@/products/erp/shared/operations'
import { getErpOperationCapability } from '@/products/erp/shared/operationAccess'

type OperationRecord = Record<string, unknown> & { id: string }
type CatalogOption = { value: string; label: string }

async function parseResponse<T>(response: Response): Promise<T> {
  return parseErpResponse<T>(response)
}

function formatValue(value: unknown, kind?: string) {
  if (value === null || value === undefined || value === '') return '-'
  if (kind === 'currency') return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value))
  if (kind === 'number') return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 }).format(Number(value))
  if (kind === 'date') {
    const normalized = String(value).slice(0, 10)
    const [year, month, day] = normalized.split('-')
    return year && month && day ? `${day}/${month}/${year}` : String(value)
  }
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  return String(value).replaceAll('_', ' ')
}

function toneForStatus(value: unknown) {
  const status = String(value || '').toLowerCase()
  if (['ativo', 'finalizado', 'finalizada', 'concluida', 'conciliada', 'normal', 'credito', 'receita'].includes(status)) return 'success' as const
  if (['cancelado', 'cancelada', 'falha', 'erro', 'vencido', 'repor', 'debito', 'despesa'].includes(status)) return 'danger' as const
  if (['pendente', 'rascunho', 'em_contagem', 'parcial', 'a_vencer'].includes(status)) return 'warning' as const
  return 'default' as const
}

function AsyncCatalogSelect({ resource, source, value, onChange, required, transactionId }: {
  resource: string
  source: NonNullable<ErpOperationField['optionSource']>
  value: string
  onChange: (value: string) => void
  required?: boolean
  transactionId?: string
}) {
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [options, setOptions] = useState<CatalogOption[]>([])
  const [selection, setSelection] = useState({ value: '', label: '' })
  const selectedLabel = value && selection.value === value ? selection.label : ''
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  // Fecha a lista um pouco depois de sair do campo (para o clique na opção valer); voltar ao campo cancela.
  const closeTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    queueMicrotask(() => { if (!controller.signal.aborted) setLoading(true) })
    const params = new URLSearchParams({ resource, source, q: deferredQuery, limit: '20' })
    if (source === 'payments' && transactionId) params.set('transactionId', transactionId)
    fetch(`/api/erp/operacoes/catalogos?${params}`, { cache: 'no-store', signal: controller.signal })
      .then((response) => parseResponse<{ records: CatalogOption[] }>(response))
      .then((body) => { if (!controller.signal.aborted) setOptions(body.records) })
      .catch((error) => { if (error instanceof Error && error.name !== 'AbortError') setOptions([]) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [deferredQuery, open, resource, source, transactionId])

  return (
    <div className="relative">
      <Input
        value={open ? query : selectedLabel}
        placeholder={value && !selectedLabel ? `Selecionado: ${value}` : 'Buscar e selecionar'}
        required={required && !value}
        role="combobox"
        aria-expanded={open}
        onFocus={() => { window.clearTimeout(closeTimer.current); setQuery(''); setOpen(true) }}
        onBlur={() => { closeTimer.current = window.setTimeout(() => setOpen(false), 120) }}
        onChange={(event) => { setQuery(event.target.value); setOpen(true) }}
      />
      {open ? (
        <div role="listbox" className="mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-gray-200 bg-white p-1 shadow-sm">
          {loading ? <div className="flex items-center gap-2 px-3 py-2 text-sm text-gray-500"><Loader2 className="size-4 animate-spin" />Buscando</div> : null}
          {!loading && !options.length ? <div className="px-3 py-2 text-sm text-gray-500">Nenhum resultado.</div> : null}
          {!loading ? options.map((option) => (
            <button
              key={option.value}
              type="button"
              className="block w-full rounded px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-100"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onChange(option.value); setSelection({ value: option.value, label: option.label }); setOpen(false) }}
            >
              {option.label}
            </button>
          )) : null}
        </div>
      ) : null}
    </div>
  )
}

function FieldControl({ field, value, resource, onChange, transactionId }: {
  field: ErpOperationField
  value: string
  resource: string
  transactionId?: string
  onChange: (value: string) => void
}) {
  if (field.type === 'select' && field.optionSource) {
    return <AsyncCatalogSelect resource={resource} source={field.optionSource} value={value} onChange={onChange} required={field.required} transactionId={transactionId} />
  }
  if (field.type === 'select') {
    const options = field.options || []
    return (
      <select
        id={field.key}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={field.required}
        className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-900 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-100"
      >
        <option value="">Selecione</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    )
  }
  return (
    <Input
      id={field.key}
      type={field.type}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required={field.required}
      placeholder={field.placeholder}
      step={field.type === 'number' ? '0.0001' : undefined}
      className="h-10"
    />
  )
}

export function ErpOperationsWorkspacePage({ config, refreshRevision = 0, onChanged, embedded = false }: { config: ErpOperationConfig; refreshRevision?: number; onChanged?: () => Promise<void>; /** Dentro de outra tela (ex.: Conciliação): sem o cabeçalho e a barra de filtros da lista. */ embedded?: boolean }) {
  const isSalesWorkspace = config.resource === 'contratos'
  const isStockWorkspace = getErpSection('estoque').modules.some(module => module.id === config.moduleId)
  const isWorkspace = !embedded
  const ownerSection = ERP_NAVIGATION.find(section => section.modules.some(module => module.id === config.moduleId))
  const identityColumn = config.columns.find(column => ['nome', 'produto', 'descricao'].includes(column.key))?.key ?? config.columns[0]?.key
  const workspaceTitles: Record<string, string> = {
    'posicao-estoque': 'Situação do estoque', movimentacoes: 'Movimentações de estoque',
    inventarios: 'Inventários', transferencias: 'Transferências de estoque',
    'locais-estoque': 'Locais de estoque', kits: 'Kits de produtos', 'conversoes-unidades': 'Conversões de unidades',
  }
  const [records, setRecords] = useState<OperationRecord[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] = useState<'create' | 'row'>('create')
  const [contractId,setContractId] = useState<string|null>(null)
  const [selectedRecord, setSelectedRecord] = useState<OperationRecord | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [ofxOpen, setOfxOpen] = useState(false)
  const [ofxAccountId, setOfxAccountId] = useState('')
  const [ofxFile, setOfxFile] = useState<File | null>(null)
  const loadRevision=useRef(0)
  const router = useRouter()
  // Cartões (contratos e situação do estoque), filtros de "Mais filtros" e período (movimentações).
  const kpiKind: ListKpiKind | null = config.resource === 'contratos' ? 'contratos' : config.resource === 'posicao-estoque' ? 'estoque' : config.resource === 'movimentacoes' ? 'movimentacoes' : config.resource === 'inventarios' ? 'inventarios' : config.resource === 'conciliacao-bancaria' ? 'conciliacao' : null
  const countOnly = kpiKind === 'estoque' || kpiKind === 'movimentacoes' || kpiKind === 'inventarios'
  const hasRowActions = Boolean(config.rowAction) || config.resource === 'contratos' || config.resource === 'inventarios'
  const hasPeriod = ['movimentacoes', 'inventarios', 'transferencias'].includes(config.resource)
  const [kpis, setKpis] = useState<KpiValues | null>(null)
  const [kpi, setKpi] = useState('todos')
  const [moreFilters, setMoreFilters] = useState<ErpFilterValues>({})
  const [period, setPeriod] = useState(() => erpClientMonthStart())
  const [locations, setLocations] = useState<CatalogOption[]>([])
  useEffect(() => {
    if (config.resource !== 'posicao-estoque') return
    const controller = new AbortController()
    fetch(`/api/erp/operacoes/catalogos?${new URLSearchParams({ resource: config.resource, source: 'locations', q: '', limit: '50' })}`, { cache: 'no-store', signal: controller.signal })
      .then(response => parseResponse<{ records: CatalogOption[] }>(response)).then(body => setLocations(body.records)).catch(() => undefined)
    return () => controller.abort()
  }, [config.resource])

  const load = useCallback(async () => {
    const revision=++loadRevision.current
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '50', query: deferredQuery })
      appendFilterParams(params, moreFilters)
      if (kpiKind && kpi !== 'todos') params.set('filter.kpi', kpi)
      if (hasPeriod) { const range = monthBounds(period); params.set('filter.data_inicio', range.start); params.set('filter.data_fim', range.end) }
      const recordsResponse = await fetch(`/api/erp/operacoes/${encodeURIComponent(config.resource)}?${params}`, { cache: 'no-store' })
      const result = await parseResponse<{ records: OperationRecord[]; total: number; kpis?: KpiValues }>(recordsResponse)
      if(revision!==loadRevision.current) return
      setRecords(result.records)
      setTotal(result.total)
      setKpis(result.kpis ?? null)
    } catch (loadError) {
      if(revision!==loadRevision.current) return
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar os dados.')
    } finally {
      if(revision===loadRevision.current) setLoading(false)
    }
  }, [config.resource, deferredQuery, page, moreFilters, kpi, kpiKind, hasPeriod, period])

  useEffect(() => { void load(); return()=>{++loadRevision.current} }, [load, refreshRevision])

  const currencyColumn = config.resource === 'posicao-estoque' ? config.columns.find(column => column.key === 'valor_estoque') : config.columns.find((column) => column.kind === 'currency')
  const monetaryTotal = currencyColumn
    ? records.reduce((sum, record) => sum + Number(record[currencyColumn.key] || 0), 0)
    : null
  const attentionCount = records.filter((record) => ['pendente', 'repor', 'vencido', 'falha', 'erro'].includes(String(record.status || record.situacao || ''))).length

  // ?novo=1 (vindo do formulário de venda ao escolher "Venda recorrente") abre o novo contrato.
  const searchParams = useSearchParams()
  const [contractOpen, setContractOpen] = useState(() => config.resource === 'contratos' && searchParams.has('novo'))
  const [movementOpen, setMovementOpen] = useState(false)
  const [countDraft, setCountDraft] = useState<{ id: string; rows: Array<{ produto_id: string; nome: string; quantidade_contada: string }> } | null>(null)
  const openCreate = () => {
    if (config.resource === 'contratos') { setError(''); setContractOpen(true); return }
    if (config.resource === 'movimentacoes') { setError(''); setMovementOpen(true); return }
    setCountDraft(null)
    setDialogMode('create')
    setSelectedRecord(null)
    setValues({})
    setError('')
    setDialogOpen(true)
  }

  // Inventário salvo para depois: reabre a contagem com o que já foi contado.
  const continueCount = async (record: OperationRecord) => {
    setError('')
    try {
      const draft = await parseResponse<{ local_estoque_id: string; data: string; motivo: string | null; itens: Array<{ produto_id: string; nome: string; quantidade_contada: string | null }> }>(
        await fetch(`/api/erp/estoque/contagem?inventario=${encodeURIComponent(String(record.id))}`, { cache: 'no-store' }))
      setCountDraft({ id: String(record.id), rows: draft.itens.map(item => ({ produto_id: item.produto_id, nome: item.nome, quantidade_contada: item.quantidade_contada == null ? '' : String(Number(item.quantidade_contada)) })) })
      setDialogMode('create'); setSelectedRecord(null)
      // A contagem é concluída na data de hoje (regra do estoque); a data original fica no histórico.
      setValues({ local_estoque_id: draft.local_estoque_id, motivo: draft.motivo || '' })
      setDialogOpen(true)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível abrir a contagem.') }
  }

  const openRowAction = (record: OperationRecord) => {
    setDialogMode('row')
    setSelectedRecord(record)
    setValues({})
    setError('')
    setDialogOpen(true)
  }

  const activeFields = dialogMode === 'row' ? config.rowAction?.fields || [] : config.fields || []
  const activeResource = dialogMode === 'row' ? config.rowAction?.resource || config.resource : config.resource

  const access = useErpAccess()
  const canCreate = access.can(getErpOperationCapability(config.resource, true)) || (config.resource === 'movimentacoes' && access.can('erp.estoque.ajustar'))
  const canSubmit = access.can(activeResource === 'movimentacoes' && values.tipo?.startsWith('ajuste') ? 'erp.estoque.ajustar' : getErpOperationCapability(activeResource, true))
  const [createOperation] = useState(()=>new ErpMutation(undefined,true))
  const submit = async (additionalValues: Record<string, unknown> = {}) => {
    if (saving || !canSubmit) return
    setSaving(true)
    setError('')
    try {
      const bodyValues: Record<string, unknown> = { ...values, ...additionalValues }
      if (dialogMode === 'row' && selectedRecord) bodyValues.transacao_bancaria_id = selectedRecord.id
      await createOperation.submit(`/api/erp/operacoes/${encodeURIComponent(activeResource)}`,{values:bodyValues})
      setDialogOpen(false)
      setSuccess(dialogMode === 'row' ? (activeResource === 'conciliar-transacao' ? 'Transação conciliada.' : 'Operação concluída.') : additionalValues.salvar_para_depois ? 'Contagem salva. Continue pelo menu da linha quando quiser.' : 'Registro salvo.')
      await load()
      await onChanged?.()
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Não foi possível salvar.')
    } finally {
      setSaving(false)
    }
  }

  const process = async () => {
    if (!config.processAction || saving || !canCreate) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(config.processAction.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const result = await parseResponse<{ total?: number; skipped?: Array<{contractId:string;reason:string}> }>(response)
      setSuccess(`${result.total || 0} venda(s) gerada(s). ${result.skipped?.map(item=>`Contrato ${item.contractId}: ${item.reason}`).join(' ') || ''}`)
      await load()
    } catch (processError) {
      setError(processError instanceof Error ? processError.message : 'Não foi possível processar.')
    } finally {
      setSaving(false)
    }
  }

  const importOfx = async () => {
    if (!ofxFile || !ofxAccountId) { setError('Selecione a conta financeira e o arquivo OFX.'); return }
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/erp/bancos/importar-ofx', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: ofxAccountId, fileName: ofxFile.name, content: await ofxFile.text() }),
      })
      const result = await parseResponse<{ imported?: number; ignored?: number }>(response)
      setSuccess(`${result.imported || 0} transacao(oes) importada(s); ${result.ignored || 0} ignorada(s).`)
      setOfxOpen(false)
      setOfxFile(null)
      await load()
      await onChanged?.()
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Não foi possível importar o OFX.')
    } finally { setSaving(false) }
  }

  const exportUrl = `/api/erp/operacoes/${encodeURIComponent(config.resource)}?format=csv&query=${encodeURIComponent(deferredQuery)}`
  const workspaceActions: ErpAction[] = [
    ...(config.primaryAction && canCreate ? [{ label: config.primaryAction, primary: true, icon: <Plus className="size-4" />, onClick: openCreate }] : []),
    ...(config.resource === 'posicao-estoque' ? [
      { label: 'Ajuste de estoque', onClick: () => router.push('/erp/estoque/movimentacoes') },
      { label: 'Novo inventário', onClick: () => router.push('/erp/estoque/inventarios') },
      { label: 'Transferência', onClick: () => router.push('/erp/estoque/transferencias') },
    ] : []),
    ...(config.processAction && canCreate ? [{ label: config.processAction.label, icon: <Play className="size-4" />, onClick: () => void process(), disabled: saving }] : []),
    ...(config.moduleId === 'conciliacao-bancaria' ? [{ label: 'Importar OFX', icon: <Upload className="size-4" />, onClick: () => { setError(''); setOfxOpen(true) } }] : []),
    { label: 'Exportar', icon: <Download className="size-4" />, onClick: () => { window.location.assign(exportUrl) } },
    ...(isSalesWorkspace ? [{ label: 'Imprimir', onClick: () => window.print() }] : []),
  ]
  const workspaceFilters: ErpMoreFilter[] = config.resource === 'contratos' ? [
    { id: 'periodicidade', label: 'Periodicidade', options: [['mensal', 'Mensal'], ['trimestral', 'Trimestral'], ['semestral', 'Semestral'], ['anual', 'Anual']] },
    { id: 'status', label: 'Situação', options: [['rascunho', 'Rascunho'], ['ativo', 'Ativo'], ['pausado', 'Pausado'], ['encerrado', 'Encerrado'], ['cancelado', 'Cancelado']] },
  ] : config.resource === 'posicao-estoque' ? (locations.length ? [{ id: 'local_estoque_id', label: 'Local de estoque', options: locations.map(option => [option.value, option.label] as [string, string]) }] : [])
    : config.resource === 'movimentacoes' ? [{ id: 'tipo', label: 'Tipo', multiple: true, options: [['entrada', 'Entrada'], ['saida', 'Saída'], ['ajuste', 'Ajuste'], ['transferencia', 'Transferência'], ['estorno', 'Estorno']] }]
    : config.resource === 'conciliacao-bancaria' ? [{ id: 'tipo', label: 'Tipo', options: [['credito', 'Crédito (entrada)'], ['debito', 'Débito (saída)']] }] : []

  return (
    <div className={isWorkspace ? 'flex min-h-full min-w-0 flex-col bg-white' : 'space-y-6'}>
      {contractId && <ErpContractDetails id={contractId} onClose={()=>setContractId(null)} onSaved={()=>void load()} />}
      {isWorkspace ? <>
        <ErpWorkspaceHeader section={ownerSection?.label ?? (isStockWorkspace ? 'Estoque' : 'Vendas')} title={isSalesWorkspace ? 'Contratos' : workspaceTitles[config.moduleId] ?? config.title} menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
        <ErpActionBar actions={workspaceActions} />
        <ErpFilterBar more={{ filters: workspaceFilters, values: moreFilters, onChange: values => { setMoreFilters(values); setPage(1) } }}>
          {hasPeriod ? <ErpMonthField label={config.resource === 'inventarios' ? 'Período de criação' : 'Período'} month={period} onChange={month => { setPeriod(month); setPage(1) }} /> : null}
          <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1) }} label={hasPeriod ? 'Pesquisar no período selecionado' : 'Pesquisar'} />
        </ErpFilterBar>
        {kpiKind ? <ErpKpiCards countOnly={countOnly} loading={!kpis} activeId={kpi} onSelect={id => { setKpi(id); setPage(1) }}
          cards={listKpiCards(kpiKind, kpis).map(card => ({ ...card, value: formatValue(card.amount, 'currency') + (kpiKind === 'contratos' ? '/mês' : '') }))} /> : null}
        <div className="erp-tablebar"><span>{total ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, total)} de {total}</span></div>
      </> : <header className="flex flex-col gap-4 border-b border-gray-200 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-normal text-gray-950">{config.title}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-gray-600">{config.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/erp/operacoes/${encodeURIComponent(config.resource)}?format=csv&query=${encodeURIComponent(deferredQuery)}`}><Download className="size-4" />Exportar</a>
          </Button>
          {config.moduleId === 'conciliacao-bancaria' ? <Button variant="outline" size="sm" onClick={() => { setError(''); setOfxOpen(true) }}><Upload className="size-4" />Importar OFX</Button> : null}
          {config.processAction && canCreate ? <Button variant="outline" size="sm" onClick={() => void process()} disabled={saving}><Play className="size-4" />{config.processAction.label}</Button> : null}
          {config.primaryAction && canCreate ? <Button size="sm" onClick={openCreate}><Plus className="size-4" />{config.primaryAction}</Button> : null}
        </div>
      </header>}

      {isWorkspace ? null : <section className="grid border-y border-gray-200 bg-gray-50/60 sm:grid-cols-3">
        <div className="px-4 py-4"><div className="text-xs font-medium text-gray-500">Registros</div><div className="mt-1 text-xl font-semibold text-gray-950">{total}</div></div>
        <div className="border-t border-gray-200 px-4 py-4 sm:border-l sm:border-t-0"><div className="text-xs font-medium text-gray-500">Atenção nesta página</div><div className="mt-1 text-xl font-semibold text-gray-950">{attentionCount}</div></div>
        <div className="border-t border-gray-200 px-4 py-4 sm:border-l sm:border-t-0"><div className="text-xs font-medium text-gray-500">{currencyColumn ? `${currencyColumn.label} nesta página` : 'Atualização'}</div><div className="mt-1 text-xl font-semibold text-gray-950">{monetaryTotal === null ? 'Em tempo real' : formatValue(monetaryTotal, 'currency')}</div></div>
      </section>}

      {error && !dialogOpen ? <div role="alert" className={`${isWorkspace ? 'mx-5 mt-4 md:mx-8 lg:mx-10' : ''} rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700`}>{error}</div> : null}
      {success ? <div role="status" className={`${isWorkspace ? 'mx-5 mt-4 md:mx-8 lg:mx-10' : ''} flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700`}><CheckCircle2 className="size-4" />{success}</div> : null}

      {isWorkspace ? null : <div className="flex items-center gap-2">
        <div className="relative max-w-md flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
          <Input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} placeholder="Buscar em todos os registros" className="h-10 pl-9" />
        </div>
        <Button variant="ghost" size="icon" onClick={() => void load()} title="Atualizar"><RefreshCw className="size-4" /></Button>
      </div>}

      {loading ? (
        <div className={isWorkspace ? 'space-y-2 px-5 py-4 md:px-8 lg:px-10' : 'space-y-2'}><Skeleton className="h-10 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
      ) : (
        <div className={isWorkspace ? 'min-h-[300px] min-w-0 flex-1 overflow-x-auto' : 'overflow-x-auto rounded-md border border-gray-200 bg-white'}>
          <Table className={isWorkspace ? 'erp-workspace-table min-w-[1000px] border-b border-[#e7e7e4]' : undefined}>
            <TableHeader><TableRow className={isWorkspace ? 'bg-[#fbfbfa] hover:bg-[#fbfbfa]' : 'hover:bg-white'}>{config.columns.map((column) => <TableHead key={column.key} className={cn(isWorkspace ? (['currency', 'number'].includes(column.kind ?? '') ? 'text-right' : undefined) : 'h-10 whitespace-nowrap bg-gray-50 text-xs font-semibold uppercase tracking-normal text-gray-500', column.key === identityColumn && 'erp-table-identity-heading')}>{column.label}</TableHead>)}{hasRowActions ? <TableHead className="w-28 bg-gray-50" /> : null}</TableRow></TableHeader>
            <TableBody>
              {records.length ? records.map((record) => (
                <TableRow key={record.id}>
                  {config.columns.map((column) => (
                    <TableCell key={column.key} className={isWorkspace && ['currency', 'number'].includes(column.kind ?? '') ? 'whitespace-nowrap text-right font-medium tabular-nums' : 'whitespace-nowrap text-sm text-gray-700'}>
                      {config.resource === 'contratos' && column.key === 'numero' ? <button className="font-medium text-[#245ea6] hover:underline" onClick={()=>setContractId(String(record.id))}>{String(record.numero)}</button> : ['nome', 'produto'].includes(column.key) ? <ErpRecordIdentity name={String(record[column.key] || '')} category={String(record.categoria || (config.resource === 'locais-estoque' ? record.tipo : '') || '')} identityKey={`${config.resource}:${record.id}`} /> : column.kind === 'status' ? (isWorkspace ? <WorkspaceStatusBadge status={String(record[column.key] || '')} tone={toneForStatus(record[column.key])} /> : <ErpStatusBadge label={formatValue(record[column.key])} tone={toneForStatus(record[column.key])} />) : formatValue(record[column.key], column.kind)}
                    </TableCell>
                  ))}
                  {hasRowActions ? <TableCell className="text-right"><ErpRowActions items={[
                    config.resource === 'contratos' && { label: 'Ver contrato', onClick: () => setContractId(String(record.id)) },
                    config.resource === 'inventarios' && { label: 'Continuar contagem', disabled: String(record.status) !== 'em_contagem' || !access.can('erp.estoque.ajustar'), onClick: () => void continueCount(record) },
                    config.rowAction && { label: config.rowAction.label, disabled: String(record.status) !== 'pendente' || !access.can(getErpOperationCapability(config.rowAction.resource, true)), onClick: () => openRowAction(record) },
                  ]} /></TableCell> : null}
                </TableRow>
              )) : <TableRow><TableCell colSpan={config.columns.length + (hasRowActions ? 1 : 0)} className="h-32 text-center text-sm text-gray-500">Nenhum registro encontrado.</TableCell></TableRow>}
            </TableBody>
          </Table>
          {kpis && config.resource === 'posicao-estoque' ? <ErpTotalsFooter title="Resumo dos produtos filtrados" subtitle={`${kpis.todos?.quantidade ?? 0} produto(s)`} items={[
            { label: 'Total disponível', value: Number(kpis.soma_disponivel?.valor ?? 0).toLocaleString('pt-BR') },
            { label: 'Custo total (R$)', value: formatValue(kpis.todos?.valor ?? 0, 'currency') },
          ]} /> : null}
          <div className={isWorkspace ? 'px-5 py-3 md:px-8 lg:px-10' : undefined}><ErpPagination page={page} pageSize={50} total={total} onPageChange={setPage} /></div>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{dialogMode === 'row' ? config.rowAction?.label : config.primaryAction}</DialogTitle><DialogDescription>{dialogMode === 'row' && selectedRecord && config.resource === 'conciliacao-bancaria'
            ? `Transação do extrato: ${formatValue(selectedRecord.data, 'date')} · ${String(selectedRecord.descricao ?? '')} · ${String(selectedRecord.tipo) === 'debito' ? '−' : ''}${formatValue(selectedRecord.valor, 'currency')}. Escolha o recebimento ou pagamento do ERP que corresponde a ela.`
            : 'Preencha os dados obrigatórios para concluir a operação.'}</DialogDescription></DialogHeader>
          <div className="grid gap-4 py-2 sm:grid-cols-2">
            {activeFields.filter(field => activeResource !== 'inventarios' || !['produto_id', 'quantidade_contada'].includes(field.key)).map((field) => (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={field.key}>{field.label}{field.required ? ' *' : ''}</Label>
                <FieldControl field={activeResource === 'movimentacoes' && field.key === 'tipo' ? { ...field, options: field.options?.filter(option => access.can(option.value.startsWith('ajuste') ? 'erp.estoque.ajustar' : 'erp.estoque.movimentar')) } : field} value={values[field.key] || ''} resource={activeResource} transactionId={dialogMode === 'row' ? selectedRecord?.id : undefined} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
              </div>
            ))}
          </div>
          {activeResource === 'inventarios' && <ErpStockCountEditor key={`${dialogOpen}:${countDraft?.id ?? ''}`} localId={values.local_estoque_id || ''} reason={values.motivo || ''} saving={saving} onSave={submit} initialRows={countDraft?.rows} inventoryId={countDraft?.id} />}
          {error ? <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancelar</Button>
            {activeResource !== 'inventarios' && <Button onClick={() => void submit()} disabled={saving || !canSubmit}>{saving ? <Loader2 className="size-4 animate-spin" /> : null}Salvar</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {movementOpen ? <StockMovementForm open={movementOpen} onOpenChange={setMovementOpen} canMove={access.can('erp.estoque.movimentar')} canAdjust={access.can('erp.estoque.ajustar')}
        onSaved={() => { setSuccess('Movimentação registrada.'); void load(); void onChanged?.() }} /> : null}

      <Dialog open={ofxOpen} onOpenChange={setOfxOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Importar extrato OFX</DialogTitle><DialogDescription>Transações repetidas são identificadas automaticamente pelo banco e pelo arquivo.</DialogDescription></DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2"><Label htmlFor="ofx-account">Conta financeira *</Label><AsyncCatalogSelect resource={config.resource} source="accounts" value={ofxAccountId} onChange={setOfxAccountId} required /></div>
            <div className="space-y-2"><Label htmlFor="ofx-file">Arquivo OFX *</Label><Input id="ofx-file" type="file" accept=".ofx,application/x-ofx" onChange={(event) => setOfxFile(event.target.files?.[0] || null)} /></div>
            {error ? <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setOfxOpen(false)} disabled={saving}>Cancelar</Button><Button onClick={() => void importOfx()} disabled={saving}>{saving ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}Importar</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    {contractOpen ? <ContractForm open onOpenChange={setContractOpen} onSaved={async () => { setSuccess('Contrato salvo.'); await load() }} /> : null}
  </div>
  )
}
