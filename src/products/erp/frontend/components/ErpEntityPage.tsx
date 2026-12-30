'use client'

import { createdRangeOptions, valueRangeOptions } from '@/products/erp/shared/listRangeFilters'
import { useErpConfirmation, useErpPrompt } from '@/products/erp/frontend/components/ErpConfirmation'

import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { ErpSubTabs } from '@/products/erp/frontend/layout/ErpSubTabs'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'
import { getErpModuleCapability, isErpConnectedModuleId } from '@/products/erp/shared/moduleAccess'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'

import { ErpDataTable } from '@/products/erp/frontend/components/ErpDataTable'
import { ErpColumnSelector, useErpTableColumns } from '@/products/erp/frontend/components/ErpTableColumns'
import { ErpEmptyState } from '@/products/erp/frontend/components/ErpEmptyState'
import { ErpFormDrawer } from '@/products/erp/frontend/components/ErpFormDrawer'
import { cardAccountHref } from '@/products/erp/frontend/modules/financeiro/cardRoutes'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { ErpKpiCards, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpFilterBar, ErpSegmentedField, ErpSearchField, type ErpFilterValues, type ErpMoreFilter } from '@/products/erp/frontend/components/ErpListControls'
import { listKpiCards, type KpiValues, type ListKpiKind } from '@/products/erp/shared/listKpis'
import { useRouter, useSearchParams } from 'next/navigation'
import { getErpSection, getErpTabGroup } from '@/products/erp/shared/navigation'
import { ERP_STATUS_ALL_VALUE } from '@/products/erp/shared/constants'
import { erpClient } from '@/products/erp/frontend/services/erpClient'
import type { ErpEntityAction, ErpEntityConfig, ErpEntityRecord } from '@/products/erp/shared/types'

export function ErpEntityPage({ config }: { config: ErpEntityConfig }) {
  const confirmAction = useErpConfirmation()
  const promptAction = useErpPrompt()

  const access = useErpAccess()
  const canManage = isErpConnectedModuleId(config.id) && access.can(getErpModuleCapability(config.id, 'manage'))
  const canAct = (action: ErpEntityAction) => action.id === 'baixar' ? access.can('erp.financeiro.baixar') : canManage
  const visibleConfig = { ...config, actions: config.actions?.filter(canAct) }
  const tableColumns = useErpTableColumns(config.columns.filter(column => column.key !== 'categoria').map((column, index) => ({
    id: column.key, label: column.label, locked: index === 0,
  })), config.id)
  const createOperation = useRef(new ErpMutation())
  const actionOperations = useRef(new Map<string, ErpMutation>())
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const router = useRouter()
  // Cartões de clientes, fornecedores, produtos e serviços (só quantidade: cadastro não tem valor a somar).
  const kpiKind: ListKpiKind | null = ['clientes', 'fornecedores', 'transportadoras'].includes(config.id) ? 'pessoas' : config.id === 'produtos' ? 'itens' : null
  const [kpi, setKpi] = useState('todos')
  const [kpis, setKpis] = useState<KpiValues | null>(null)
  const [records, setRecords] = useState<ErpEntityRecord[]>([])
  // ?novo=1 (botão "Novo" do menu) abre o formulário de cadastro.
  const askedNew = useSearchParams().has('novo')
  const [drawerOpen, setDrawerOpen] = useState(askedNew)
  const [editingRecord, setEditingRecord] = useState<ErpEntityRecord | null>(null)
  const loadRevision = useRef(0)
  const [fieldOptions, setFieldOptions] = useState<Record<string, Array<{ value: string; label: string }>>>({})
  const [brandOptions, setBrandOptions] = useState<Array<[string, string]>>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const pageSize = 50
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadRecords = useCallback(async () => {
    const revision = ++loadRevision.current
    setLoading(true)
    setError(null)
    try {
      const response = await erpClient.listEntityRecords(config, { entityId: config.id, query, filters: kpiKind && kpi !== 'todos' ? { ...filters, kpi } : filters, page, pageSize })
      if (revision !== loadRevision.current) return
      setRecords(response.records)
      setTotal(response.total)
      setKpis((response as { kpis?: KpiValues }).kpis ?? null)
    } catch (loadError) {
      if (revision !== loadRevision.current) return
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar os dados.')
      setRecords([])
    } finally {
      if (revision === loadRevision.current) setLoading(false)
    }
  }, [config, filters, page, query, kpi, kpiKind])

  useEffect(() => {
    void loadRecords()
    const revision = loadRevision
    return () => { ++revision.current }
  }, [loadRecords])

  useEffect(() => {
    const categoryType = config.id === 'produtos' ? 'produto' : config.id === 'servicos' ? 'servico' : ''
    if (config.id === 'categorias') {
      // Categorias financeiras: grupo da DRE e categoria-pai.
      void fetch('/api/erp/catalogos/categorias?estrutura=1', { cache: 'no-store' })
        .then((response) => response.ok ? response.json() : Promise.reject())
        .then((body: { grupos?: Array<{ value: string; label: string }>; raizes?: Array<{ value: string; label: string }> }) =>
          setFieldOptions({ dre_grupo_id: body.grupos || [], categoria_pai_id: body.raizes || [] }))
        .catch(() => setFieldOptions({}))
      return
    }
    if (config.id === 'categorias-cadastro') {
      void fetch('/api/erp/catalogos/categorias?estrutura=cadastro', { cache: 'no-store' })
        .then((response) => response.ok ? response.json() : Promise.reject())
        .then((body: { raizes?: Array<{ value: string; label: string }> }) => setFieldOptions({ categoria_pai_id: body.raizes || [] }))
        .catch(() => setFieldOptions({}))
      return
    }
    const json = (url: string) => fetch(url, { cache: 'no-store' }).then(response => response.ok ? response.json() : Promise.reject()).catch(() => null)
    void Promise.all([
      categoryType ? json(`/api/erp/catalogos/categorias?tipo=${categoryType}${config.id === 'servicos' ? '&identificador=id' : ''}`) : null,
      // Produto: unidade escolhida da lista de unidades (guarda a abreviação) e marca.
      config.id === 'produtos' ? json('/api/erp/unidades-medida?filter.status=ativo&pageSize=100') : null,
      config.id === 'produtos' ? json('/api/erp/marcas?filter.status=ativo&pageSize=100') : null,
      ['produtos', 'servicos'].includes(config.id) ? json('/api/erp/centros-custo?filter.status=ativo&pageSize=100') : null,
    ]).then(([categories, units, brands, centers]: Array<{ options?: Array<{ value: string; label: string }>; records?: Array<{ id: string; nome: string; abreviacao?: string }> } | null>) => {
      const options: Record<string, Array<{ value: string; label: string }>> = {}
      if (categoryType) options[config.id === 'servicos' ? 'categoria_id' : 'categoria'] = categories?.options || []
      if (units) options.unidade_medida = (units.records || []).map(unit => ({ value: String(unit.abreviacao), label: `${unit.abreviacao} — ${unit.nome}` }))
      if (brands) options.marca_id = [{ value: 'sem_marca', label: 'Sem marca' }, ...(brands.records || []).map(brand => ({ value: brand.id, label: brand.nome }))]
      if (centers) options.centro_custo_id = (centers.records || []).map(center => ({ value: center.id, label: center.nome }))
      setFieldOptions(options)
      if (brands?.records?.length) setBrandOptions(brands.records.map(brand => [brand.id, brand.nome] as [string, string]))
    })
  }, [config])

  async function createRecord(values: Record<string, unknown>) {
    if (!canManage) throw new Error('Você não tem permissão para salvar este cadastro.')
    if (editingRecord) {
      await erpClient.updateEntityRecord(config, editingRecord.id, {
        values,
        expectedVersion: Number(editingRecord.versao || 0),
      })
    } else {
      const created = await erpClient.createEntityRecord(config, { entityId: config.id, values, operation: createOperation.current })
      // Conta nova do tipo cartão de crédito: segue para configurar fechamento e vencimento e lançar a fatura.
      if (config.id === 'contas-financeiras' && values.tipo === 'cartao' && created?.record?.id) { router.push(cardAccountHref(String(created.record.id))); return }
    }
    setEditingRecord(null)
    await loadRecords()
  }

  async function editRecord(record: ErpEntityRecord) {
    setError(null)
    try {
      const response = await erpClient.getEntityRecord(config, record.id)
      setEditingRecord(response.record)
      setDrawerOpen(true)
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : 'Não foi possível abrir o registro.')
    }
  }

  async function deactivateRecord(record: ErpEntityRecord) {
    if (!(await confirmAction({ title: 'Desativar cadastro', description: 'O cadastro ficará inativo. Os registros e vínculos históricos serão preservados.', details: String(record.nome || record.codigo || record.id), confirmLabel: 'Desativar', destructive: true }))) return
    setLoading(true)
    setError(null)
    try {
      await erpClient.deactivateEntityRecord(config, record.id, Number(record.versao || 0))
      await loadRecords()
    } catch (deactivateError) {
      setError(deactivateError instanceof Error ? deactivateError.message : 'Não foi possível desativar o registro.')
    } finally { setLoading(false) }
  }

  async function runAction(action: ErpEntityAction, record: ErpEntityRecord) {
    if (!canAct(action)) return
    const message = action.confirmMessage || `${action.label} este registro?`
    if (action.id !== 'baixar' && !(await confirmAction({ title: action.label, description: message, details: String(record.nome || record.descricao || record.numero || record.id), confirmLabel: action.label }))) return

    const actionRecordId = action.id === 'baixar' ? String(record.parcela_id || '') : record.id
    if (!actionRecordId) {
      setError('Não foi possível localizar a parcela aberta para baixa.')
      return
    }

    const values: Record<string, unknown> = config.id === 'pedidos' ? {expectedVersion:Number(record.versao)} : {}
    if (action.id === 'baixar') {
      const defaultValue = Math.max(0, Number(record.saldo ?? (Number(record.valor || 0) - Number(record.valor_pago || 0))))
      const typedValue = await promptAction({ title: action.label, description: 'Informe o valor a registrar nesta parcela.', details: String(record.descricao || record.id), inputLabel: 'Valor da baixa', defaultValue: String(defaultValue), maximum: defaultValue, confirmLabel: 'Registrar baixa' })
      if (typedValue === null) return
      values.valor = typedValue
    }

    setLoading(true)
    setError(null)
    try {
      const key = action.id + ':' + actionRecordId
      if (!actionOperations.current.has(key)) actionOperations.current.set(key, new ErpMutation(undefined, action.id === 'baixar'))
      await erpClient.runEntityAction(config, { actionId: action.id, recordId: actionRecordId, values, operation: actionOperations.current.get(key) })
      await loadRecords()
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Não foi possível executar a ação.')
    } finally {
      setLoading(false)
    }
  }

  // Os filtros do cadastro (situação, tipo, categoria…) no painel "Mais filtros".
  const moreFilters: ErpMoreFilter[] = config.filters.filter(filter => !(config.id === 'categorias' && filter.key === 'tipo')).map(filter => ({ id: filter.key, label: filter.label, options: filter.options.filter(option => option.value && option.value !== ERP_STATUS_ALL_VALUE).map(option => [option.value, option.label] as [string, string]) }))
  if (['clientes', 'fornecedores', 'transportadoras', 'produtos', 'servicos'].includes(config.id)) {
    if (['produtos', 'servicos'].includes(config.id)) moreFilters.push({ id: 'faixa_valor', label: 'Valor', options: valueRangeOptions() })
    if (config.id === 'produtos' && brandOptions.length) moreFilters.push({ id: 'marca_id', label: 'Marca', options: brandOptions })
    moreFilters.push({ id: 'data_cadastro', label: 'Data de cadastro', options: createdRangeOptions() })
  }
  const moreValues: ErpFilterValues = Object.fromEntries(Object.entries(filters).filter(([, value]) => value && value !== ERP_STATUS_ALL_VALUE).map(([key, value]) => [key, [value]]))
  const applyMoreFilters = (values: ErpFilterValues) => { setFilters(Object.fromEntries(Object.entries(values).filter(([, list]) => list.length).map(([key, list]) => [key, list[0]]))); setPage(1) }

  return (
    <div className="flex min-h-full min-w-0 flex-col bg-white">
      <ErpWorkspaceHeader
        section={getErpTabGroup(config.sectionId, config.id)?.label ?? getErpSection(config.sectionId).label}
        title={config.id === 'servicos' ? 'Serviços' : config.id === 'contas-financeiras' ? 'Contas bancárias' : config.label}
        menuItems={[
          { label: 'Atualizar dados', onSelect: () => void loadRecords() },
          // Atalho para Configurações › Estoque (verificar estoque ao criar venda), como no Conta Azul.
          ...(config.sectionId === 'estoque' ? [{ label: 'Configurar estoque', onSelect: () => router.push('/configuracoes?secao=estoque') }] : []),
        ]}
      />
      <ErpActionBar actions={[
        ...(canManage && config.fields.length > 0 ? [{ label: config.primaryActionLabel, primary: true, icon: <Plus className="size-4" />, onClick: () => { setEditingRecord(null); setDrawerOpen(true) } }] : []),
        ...(canManage && config.id === 'produtos' ? [{ label: 'Novo kit de produtos', accent: true, onClick: () => router.push('/erp/estoque/kits') }] : []),
        ...(canManage && ['clientes', 'fornecedores', 'produtos', 'servicos'].includes(config.id) ? [{ label: 'Importar planilha', onClick: () => router.push('/erp/cadastros/importacoes') }] : []),
      ]} />
      <ErpSubTabs />
      <ErpFilterBar more={{ filters: moreFilters, values: moreValues, onChange: applyMoreFilters }}>
        <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1) }} label="Pesquisar" placeholder={config.searchPlaceholder} />
        {config.id === 'categorias' ? <ErpSegmentedField label="Categorias de" value={filters.tipo ?? ''} options={[['', 'Todas'], ['receita', 'Receita'], ['despesa', 'Despesa']]} onChange={value => { setFilters(current => ({ ...current, tipo: value })); setPage(1) }} /> : null}
      </ErpFilterBar>
      {kpiKind ? <ErpKpiCards countOnly loading={!kpis} activeId={kpi} noun={['cadastro', 'cadastros']} onSelect={id => { setKpi(id); setPage(1) }}
        cards={listKpiCards(kpiKind, kpis).map(card => ({ ...card, value: card.count.toLocaleString('pt-BR') }))} />
        : null}
      <div className="erp-tablebar"><span>{total ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, total)} de {total}</span><ErpColumnSelector {...tableColumns} /></div>

      {error ? (
        <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 md:mx-8 lg:mx-10">
          {error}
        </div>
      ) : null}

      <div className="min-h-[300px] min-w-0 flex-1">{loading ? (
        <div role="status" className="px-5 py-10 text-center text-sm text-gray-500">
          Carregando dados...
        </div>
      ) : records.length > 0 ? (
        <div>
          <ErpDataTable config={visibleConfig} records={records} columnVisibility={tableColumns.visibility} onAction={(action, record) => void runAction(action, record)}
            onEdit={canManage ? (record) => void editRecord(record) : undefined} onDeactivate={canManage ? (record) => void deactivateRecord(record) : undefined} />
          <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={pageSize} total={total} onPageChange={setPage} /></div>
        </div>
      ) : (
        <div className="px-5 py-6 md:px-8 lg:px-10"><ErpEmptyState
          title={config.emptyState.title}
          description={config.emptyState.description}
          actionLabel={canManage && config.fields.length > 0 ? config.primaryActionLabel : undefined}
          onAction={canManage && config.fields.length > 0 ? () => { setEditingRecord(null); setDrawerOpen(true) } : undefined}
        /></div>
      )}</div>

      <ErpFormDrawer config={config} open={drawerOpen} onOpenChange={(open) => { setDrawerOpen(open); if (!open) setEditingRecord(null) }}
        onSubmit={createRecord} initialValues={editingRecord} fieldOptions={fieldOptions} />
    </div>
  )
}
