'use client'

import { ErpMoneyInput, focarNumeroRecusado } from '@/products/erp/frontend/components/ErpFullForm'
import { createdRangeOptions, recurrenceOptions, valueRangeOptions } from '@/products/erp/shared/listRangeFilters'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'

import { ErpAttachments, ErpPaymentReceipts, uploadErpAttachment } from '@/products/erp/frontend/components/ErpAttachments'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'

import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'

import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Banknote, FileSpreadsheet, Loader2, Plus, RotateCcw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpColumnSelector, useErpTableColumns } from '@/products/erp/frontend/components/ErpTableColumns'
import { ErpRecordIdentity } from '@/products/erp/frontend/components/ErpRecordIdentity'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { FinancialInstallmentActions } from './FinancialInstallmentActions'
import { DeleteFinancialTitleDialog, FinancialEntryForm } from './FinancialEntryForm'
import { financeDisplayStatus, financeKpiCards, type FinanceKpi, type FinanceKpiValues } from '@/products/erp/shared/financeKpis'
import { ErpActionBar, ErpRowActions, ErpFilterBar, monthBounds, ErpSegmentedField, ErpSelectField, ErpSelectionBar, ErpSelectionAction, ErpTotalsFooter, ErpMonthField, ErpSearchField, appendFilterParams, type ErpFilterValues, type ErpMoreFilter } from '@/products/erp/frontend/components/ErpListControls'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { erpClientToday, erpClientMonthStart } from '@/products/erp/frontend/services/erpTimeZone'

type Option = { id: string; nome: string; padrao?: boolean }
type Catalogs = { financialAccounts: Option[]; paymentMethods: Array<Option & { tipo?: string; conta_maquininha_id?: string | null; conta_maquininha?: string | null }>; categories?: Option[]; costCenters?: Option[] }
type Receivable = { id: string; conta_id: string; tipo_lancamento?: string; parcela_id: string; conta_financeira_id?: string; metodo_pagamento_id?: string; entidade_id: string; descricao: string; categoria: string; documento: string; cliente: string; parcela: number; vencimento: string; valor: number; valor_pago: number; credito: number; renegociado: number; saldo: number; status: string }
type Payment = { id: string; data_pagamento: string; valor: number; juros: number; multa: number; desconto: number; taxa: number; valor_liquido: number; estornado_em: string; estorno_de_pagamento_id: string; numero_parcela: number; conta_financeira: string; metodo_pagamento: string }

const today = () => erpClientToday()
const currency = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
const dateLabel = (value: string) => value ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(new Date(value + 'T12:00:00Z')) : '—'
const monthRange = (value: Date) => {
  const start = new Date(Date.UTC(value.getFullYear(), value.getMonth(), 1)).toISOString().slice(0, 10)
  const end = new Date(Date.UTC(value.getFullYear(), value.getMonth() + 1, 0)).toISOString().slice(0, 10)
  return { start, end }
}

async function parseResponse<T>(response: Response): Promise<T> {
  return parseErpResponse<T>(response)
}

/** `salesOnly`: a aba Parcelas a receber de Vendas, só com o que veio de vendas; `saleType` abre já filtrada (endereços antigos). */
export function ReceivablesWorkspacePage({ salesOnly = false, saleType: initialSaleType = '' }: { salesOnly?: boolean; saleType?: '' | 'produto' | 'servico' } = {}) {
  const [saleType, setSaleType] = useState(initialSaleType)
  const confirmAction = useErpConfirmation()

  const access = useErpAccess()
  const router = useRouter()
  const canSettle = access.can('erp.financeiro.baixar')
  const canReverse = access.can('erp.financeiro.estornar')
  const tableColumns = useErpTableColumns([
    { id: 'descricao', label: 'Descrição', locked: true },
    { id: 'vencimento', label: 'Vencimento', locked: true },
    { id: 'entidade', label: 'Cliente', locked: true },
    { id: 'principal', label: 'Principal' },
    { id: 'dinheiro', label: 'Dinheiro', defaultVisible: false },
    { id: 'credito', label: 'Crédito', defaultVisible: false },
    { id: 'saldo', label: 'Saldo', locked: true },
    { id: 'situacao', label: 'Situação', locked: true },
  ], 'contas-a-receber')
  const visibleCellCount = Object.values(tableColumns.visibility).filter(Boolean).length + 2
  const [records, setRecords] = useState<Receivable[]>([])
  const [page, setPage] = useState(1)
  const [totalRecords, setTotalRecords] = useState(0)
  const [catalogs, setCatalogs] = useState<Catalogs>({ financialAccounts: [], paymentMethods: [] })
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  // ?novo=1 (botão "Novo" do menu) abre a nova receita.
  const askedNew = useSearchParams().has('novo')
  const [incomeOpen, setIncomeOpen] = useState(askedNew)
  // Editar e excluir um lançamento (os feitos à mão, ainda sem recebimento/pagamento).
  const [editTitle, setEditTitle] = useState<{ contaId: string; partyName: string } | null>(null)
  const [deleteTitle, setDeleteTitle] = useState<{ contaId: string; label: string } | null>(null)
  const [operationsRecord, setOperationsRecord] = useState<Receivable | null>(null)
  const [moreFilters, setMoreFilters] = useState<ErpFilterValues>({})
  const [account, setAccount] = useState('')
  const [period, setPeriod] = useState(() => erpClientMonthStart())
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [kpi, setKpi] = useState<FinanceKpi>('todos')
  const [kpis, setKpis] = useState<FinanceKpiValues | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [paymentOperation] = useState(() => new ErpMutation(undefined, true))
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Receivable | null>(null)
  const [paymentOpen, setPaymentOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  // Comprovante opcional enviado junto com a baixa (anexado ao pagamento).
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  // Cartão de crédito: em quantas parcelas o cliente pagou (define os repasses quando a forma é "parcelado").
  const [cardInstallments, setCardInstallments] = useState('1')
  const [payments, setPayments] = useState<Payment[]>([])
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(today())
  const [financialAccountId, setFinancialAccountId] = useState('')
  const [paymentMethodId, setPaymentMethodId] = useState('')
  const [interest, setInterest] = useState('0')
  const [fine, setFine] = useState('0')
  const [discount, setDiscount] = useState('0')
  const [fee, setFee] = useState('0')

  const loadData = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const params = new URLSearchParams()
      params.set('page', String(page)); params.set('pageSize', '50')
      if (deferredQuery.trim()) params.set('query', deferredQuery.trim())
      appendFilterParams(params, moreFilters)
      if (account) params.set('filter.conta_financeira_id', account)
      if (kpi !== 'todos') params.set('filter.kpi', kpi)
      if (salesOnly) params.set('filter.de_venda', 'sim')
      if (saleType) params.set('filter.tipo_item', saleType)
      const range = monthRange(period)
      params.set('filter.vencimento_inicio', range.start)
      params.set('filter.vencimento_fim', range.end)
      const [recordsResponse, catalogsResponse] = await Promise.all([
        fetch(`/api/erp/contas-a-receber${params.size ? `?${params}` : ''}`, { cache: 'no-store' }),
        fetch('/api/erp/vendas/catalogos', { cache: 'no-store' }),
      ])
      const recordsPage = await parseResponse<{ records: Receivable[]; total: number; kpis?: FinanceKpiValues }>(recordsResponse)
      setRecords(recordsPage.records); setTotalRecords(recordsPage.total)
      setKpis(recordsPage.kpis ?? null)
      setCatalogs(await parseResponse<Catalogs>(catalogsResponse))
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar contas a receber.') }
    finally { setLoading(false) }
  }, [deferredQuery, page, period, moreFilters, kpi, account, saleType, salesOnly])

  useEffect(() => { void loadData() }, [loadData])

  const allSelected = records.length > 0 && records.every((record) => selectedIds.has(record.parcela_id))
  const selectedTotal = useMemo(() => records.filter((record) => selectedIds.has(record.parcela_id)).reduce((sum, record) => sum + record.saldo, 0), [records, selectedIds])


  function openPayment(record: Receivable) {
    setSelected(record); setPaymentAmount(String(record.saldo)); setPaymentDate(today())
    setFinancialAccountId(catalogs.financialAccounts.find(item => item.id === record.conta_financeira_id)?.id || catalogs.financialAccounts.find(item => item.padrao)?.id || ''); setPaymentMethodId(catalogs.paymentMethods.find(item => item.id === record.metodo_pagamento_id)?.id || ''); setReceiptFile(null); setCardInstallments('1')
    setInterest('0'); setFine('0'); setDiscount('0'); setFee('0'); setError(null); setPaymentOpen(true)
  }

  // Forma ligada a uma maquininha: o recebimento entra na conta dela, e não na conta escolhida.
  const cardMethod = catalogs.paymentMethods.find(method => method.id === paymentMethodId && method.conta_maquininha_id)

  async function savePayment() {
    if (!canSettle || focarNumeroRecusado()) return
    if (!selected?.parcela_id) return
    setSaving(true); setError(null)
    try {
      const settled = await paymentOperation.submit(`/api/erp/contas-receber-parcelas/${selected.parcela_id}/baixar`, { values: { valor: paymentAmount, data_pagamento: paymentDate, conta_financeira_id: cardMethod ? undefined : financialAccountId, metodo_pagamento_id: paymentMethodId, juros: interest, multa: fine, desconto: discount, taxa: fee, parcelas_cartao: Number(cardInstallments) || 1 } })
      const paymentId = (settled as { payment?: { id?: string | number } } | undefined)?.payment?.id
      if (receiptFile && paymentId) {
        try { await uploadErpAttachment('pagamento', paymentId, receiptFile, 'comprovante') }
        catch (receiptError) { setError(`Recebimento registrado, mas o comprovante não foi anexado: ${receiptError instanceof Error ? receiptError.message : 'tente pelo histórico.'}`) }
      }
      setReceiptFile(null)
      setPaymentOpen(false); await loadData()
    } catch (paymentError) { setError(paymentError instanceof Error ? paymentError.message : 'Não foi possível registrar o recebimento.') }
    finally { setSaving(false) }
  }

  // Receita prevista: entra no fluxo de caixa projetado; ao efetivar passa a contar no resultado e pode ser recebida.
  async function makeEffective(record: Receivable) {
    setSaving(true); setError(null)
    try {
      await parseResponse(await fetch('/api/erp/financeiro/efetivar-previsao', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: { conta_id: record.conta_id, lado: 'receber' } }),
      }))
      await loadData()
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível efetivar a receita prevista.') }
    finally { setSaving(false) }
  }

  async function openHistory(record: Receivable) {
    setSelected(record); setError(null)
    try {
      const body = await parseResponse<{ records: Payment[] }>(await fetch(`/api/erp/pagamentos?tipo=receber&conta_id=${record.conta_id}`, { cache: 'no-store' }))
      setPayments(body.records); setHistoryOpen(true)
    } catch (historyError) { setError(historyError instanceof Error ? historyError.message : 'Não foi possível carregar o histórico.') }
  }

  async function reversePayment(payment: Payment) {
    if (!canReverse) return
    if (!(await confirmAction({ title: 'Estornar recebimento', description: 'O recebimento será revertido, o saldo da parcela será reaberto e a conta financeira será ajustada. O histórico será preservado.', details: [selected?.descricao, currency(payment.valor_liquido)].filter(Boolean).join(' · '), confirmLabel: 'Estornar recebimento', destructive: true }))) return
    setSaving(true); setError(null)
    try {
      await parseResponse(await fetch(`/api/erp/pagamentos/${payment.id}/estornar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ motivo: 'Estorno solicitado no ERP' }) }))
      if (selected) await openHistory(selected)
      await loadData()
    } catch (reverseError) { setError(reverseError instanceof Error ? reverseError.message : 'Não foi possível estornar.') }
    finally { setSaving(false) }
  }

  const cashIn = Math.max(0, Number(paymentAmount || 0) + Number(interest || 0) + Number(fine || 0) - Number(discount || 0) - Number(fee || 0))

  return <div className="flex min-h-full flex-col bg-white">
    <ErpWorkspaceHeader section={salesOnly ? 'Vendas' : 'Financeiro'} title={salesOnly ? 'Parcelas a receber' : 'Contas a receber'} menuItems={[{ label: 'Atualizar dados', onSelect: () => void loadData() }, { label: 'Cadastro de categorias', onSelect: () => router.push('/erp/cadastros/categorias') }]} />
    <ErpActionBar actions={[
      ...(!salesOnly && access.can('erp.financeiro.gerenciar') ? [{ label: 'Nova receita', primary: true, icon: <Plus className="size-4" />, onClick: () => { setError(null); setIncomeOpen(true) } }] : []),
      ...(!salesOnly && access.can('erp.financeiro.gerenciar') ? [{ label: 'Importar planilha', icon: <FileSpreadsheet className="size-4" />, onClick: () => router.push('/erp/cadastros/importacoes') }] : []),
    ]} />
    <ErpFilterBar more={{ filters: [...RECEIVABLE_FILTERS, ...catalogFilters(catalogs)], values: moreFilters, onChange: values => { setMoreFilters(values); setPage(1) } }}>
      <ErpMonthField month={period} onChange={month => { setPeriod(month); setPage(1); setSelectedIds(new Set()) }} />
      <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1) }} />
      {salesOnly ? <ErpSegmentedField label="Tipo de item" value={saleType} options={[['', 'Todos'], ['produto', 'Produtos'], ['servico', 'Serviços']]} onChange={value => { setSaleType(value); setPage(1) }} /> : null}
      <ErpSelectField label="Conta" value={account} options={catalogs.financialAccounts.map(item => [item.id, item.nome])} onChange={value => { setAccount(value); setPage(1) }} />
    </ErpFilterBar>
    <ErpKpiCards loading={!kpis} activeId={kpi} noun={['lançamento', 'lançamentos']} onSelect={id => { setKpi(id as FinanceKpi); setPage(1); setSelectedIds(new Set()) }}
      cards={financeKpiCards(kpis, 'receber').map(card => ({ ...card, value: currency(card.amount) }))} />
    <ErpSelectionBar count={selectedIds.size}>
      <ErpSelectionAction disabled={selectedIds.size === 0} onClick={() => setSelectedIds(new Set())}>Limpar seleção</ErpSelectionAction>
      {selectedIds.size > 0 ? <span>Saldo selecionado: {currency(selectedTotal)}</span> : null}
      <span className="ml-auto">{totalRecords ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, totalRecords)} de {totalRecords}</span><ErpColumnSelector {...tableColumns} />
    </ErpSelectionBar>
    {error ? <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700 md:mx-8 lg:mx-10">{error}</div> : null}
    <div className="min-h-[300px] flex-1 overflow-x-auto">
      <Table className="erp-workspace-table border-b border-[#e7e7e4]" style={{ minWidth: 980 + ['natureza', 'dinheiro', 'credito'].filter(key => tableColumns.visibility[key]).length * 100 }}>
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="w-12 px-4"><Checkbox checked={allSelected} onCheckedChange={(checked) => setSelectedIds(checked ? new Set(records.map((record) => record.parcela_id)) : new Set())} aria-label="Selecionar todos os lançamentos desta página" /></TableHead><TableHead>Vencimento</TableHead><TableHead className="erp-table-identity-heading">Descrição</TableHead><TableHead>Cliente</TableHead>{tableColumns.visibility.principal ? <TableHead className="text-right">Principal</TableHead> : null}{tableColumns.visibility.dinheiro ? <TableHead className="text-right">Dinheiro</TableHead> : null}{tableColumns.visibility.credito ? <TableHead className="text-right">Crédito</TableHead> : null}<TableHead className="text-right">Saldo</TableHead><TableHead>Situação</TableHead><TableHead className="w-36" /></TableRow></TableHeader>
        <TableBody>{loading ? <TableRow><TableCell colSpan={visibleCellCount} className="h-40 text-center text-[#777]"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando lançamentos</TableCell></TableRow> : records.length === 0 ? <TableRow><TableCell colSpan={visibleCellCount} className="h-40 text-center text-[#777]">Nenhum lançamento encontrado neste período.</TableCell></TableRow> : records.map((record) => {
          const checked = selectedIds.has(record.parcela_id)
          return <TableRow key={record.parcela_id} data-state={checked ? 'selected' : undefined} className="hover:bg-[#fafaf8] data-[state=selected]:bg-[#f5f6ec]"><TableCell className="px-4"><Checkbox checked={checked} onCheckedChange={(next) => setSelectedIds((current) => { const copy = new Set(current); if (next) copy.add(record.parcela_id); else copy.delete(record.parcela_id); return copy })} aria-label={'Selecionar ' + record.descricao} /></TableCell><TableCell className="whitespace-nowrap">{dateLabel(record.vencimento)}</TableCell><TableCell><ErpRecordIdentity name={record.descricao} category={record.categoria} identityKey={'receber:' + record.conta_id} icon={<Banknote className="size-5" />} /></TableCell><TableCell><p className="font-medium text-[#252525]">{record.cliente}</p><p className="mt-0.5 text-[12px] text-[#7a7a7a]">{record.documento ? record.documento + ' · ' : ''}Parcela {record.parcela}</p></TableCell>{tableColumns.visibility.principal ? <TableCell className="text-right tabular-nums">{currency(record.valor)}</TableCell> : null}{tableColumns.visibility.dinheiro ? <TableCell className="text-right tabular-nums">{currency(record.valor_pago)}</TableCell> : null}{tableColumns.visibility.credito ? <TableCell className="text-right tabular-nums">{currency(record.credito)}</TableCell> : null}<TableCell className="text-right font-medium tabular-nums">{currency(record.saldo)}</TableCell><TableCell><ErpStatusBadge status={financeDisplayStatus(record)} /></TableCell><TableCell className="text-right"><ErpRowActions items={[
                canSettle && record.tipo_lancamento !== 'previsao' && record.saldo > 0 && !['cancelado','renegociado'].includes(record.status) && { label: 'Receber', onClick: () => openPayment(record) },
                access.can('erp.financeiro.gerenciar') && record.tipo_lancamento === 'previsao' && { label: 'Efetivar', disabled: saving, onClick: () => void makeEffective(record) },
                access.can('erp.financeiro.gerenciar') && Number(record.valor_pago) === 0 && Number(record.credito || 0) === 0 && !['pago','cancelado','renegociado','parcial'].includes(record.status) && { label: 'Editar', onClick: () => setEditTitle({ contaId: String(record.conta_id), partyName: record.cliente }) },
                access.can('erp.financeiro.gerenciar') && Number(record.valor_pago) === 0 && Number(record.credito || 0) === 0 && !['pago','cancelado','renegociado','parcial'].includes(record.status) && { label: 'Excluir', onClick: () => setDeleteTitle({ contaId: String(record.conta_id), label: `${record.descricao} · ${record.cliente}` }) },
                { label: 'Composição e operações', onClick: () => setOperationsRecord(record) },
                { label: 'Histórico e anexos', onClick: () => void openHistory(record) },
              ]} /></TableCell></TableRow>
        })}</TableBody>
      </Table>
      {kpis ? <ErpTotalsFooter title="Totais do período" subtitle={`${monthBounds(period).start.split('-').reverse().join('/')} a ${monthBounds(period).end.split('-').reverse().join('/')}`} items={[
        { label: 'Em aberto (A vencer)', value: currency(kpis.a_vencer.valor) },
        { label: 'Em aberto (Vence hoje)', value: currency(kpis.hoje.valor) },
        { label: 'Em aberto (Vencido)', value: currency(kpis.vencidos.valor) },
        { label: 'Recebidos', value: currency(kpis.quitados.valor) },
        { label: 'Previsões (fora do total)', value: currency(kpis.previsoes.valor) },
        { label: 'Total do período', value: currency(kpis.todos.valor) },
      ]} /> : null}
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={totalRecords} onPageChange={setPage} /></div>
    </div>

    {incomeOpen ? <FinancialEntryForm side="receber" open onOpenChange={setIncomeOpen} catalogs={{ ...catalogs, categories: catalogs.categories ?? [], costCenters: catalogs.costCenters ?? [] }} canSettle={canSettle} onSaved={loadData} /> : null}
    {editTitle ? <FinancialEntryForm key={editTitle.contaId} side="receber" open onOpenChange={open => { if (!open) setEditTitle(null) }} catalogs={{ ...catalogs, categories: catalogs.categories ?? [], costCenters: catalogs.costCenters ?? [] }} canSettle={canSettle} onSaved={loadData} editing={editTitle} /> : null}
    {deleteTitle ? <DeleteFinancialTitleDialog side="receber" contaId={deleteTitle.contaId} label={deleteTitle.label} onClose={() => setDeleteTitle(null)} onDone={loadData} /> : null}
    {operationsRecord ? <FinancialInstallmentActions key={operationsRecord.parcela_id} record={operationsRecord} side="receber" entityName={operationsRecord.cliente} accounts={catalogs.financialAccounts} methods={catalogs.paymentMethods} categories={catalogs.categories} costCenters={catalogs.costCenters} canManage={access.can('erp.financeiro.gerenciar')} canReverse={canReverse} onChanged={loadData} onClose={() => setOperationsRecord(null)} /> : null}
    <Dialog open={paymentOpen} onOpenChange={setPaymentOpen}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>Registrar recebimento</DialogTitle></DialogHeader><div className="grid gap-4 py-2 md:grid-cols-2"><FormInput label="Valor principal" value={paymentAmount} onChange={setPaymentAmount} type="number" /><FormInput label="Data do recebimento" value={paymentDate} onChange={setPaymentDate} type="date" />{cardMethod ? <div className="grid content-start gap-2 text-sm"><span className="font-medium">Conta de recebimento</span><p role="status" className="rounded-md bg-gray-50 px-3 py-2 text-gray-700">Entra em {cardMethod.conta_maquininha}. Com esta forma, o dinheiro vai para a conta da maquininha, e o ERP lança a taxa e o repasse ao banco. Para receber em outra conta, troque a forma.</p></div> : <FormSelect label="Conta de recebimento" value={financialAccountId} onChange={setFinancialAccountId} options={catalogs.financialAccounts} />}<FormSelect label="Forma de recebimento" value={paymentMethodId} onChange={setPaymentMethodId} options={catalogs.paymentMethods} /><FormInput label="Juros" value={interest} onChange={setInterest} type="number" /><FormInput label="Multa" value={fine} onChange={setFine} type="number" /><FormInput label="Desconto" value={discount} onChange={setDiscount} type="number" /><FormInput label="Tarifa" value={fee} onChange={setFee} type="number" /><div className="md:col-span-2 rounded-md bg-gray-50 p-4"><p className="text-xs text-gray-500">Entrada líquida na conta</p><p className="mt-1 text-xl font-semibold">{currency(cashIn)}</p></div>{catalogs.paymentMethods.find((method) => String(method.id) === String(paymentMethodId))?.tipo === 'cartao_credito' ? <label className="grid gap-1 text-sm"><span className="text-xs font-medium text-gray-600">Parcelas no cartão</span><input type="number" min={1} max={24} className="h-10 rounded-md border px-3 text-sm" value={cardInstallments} onChange={(event) => setCardInstallments(event.target.value)} /></label> : null}<label className="grid gap-1 text-sm md:col-span-2"><span className="text-xs font-medium text-gray-600">Comprovante (opcional)</span><input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="text-sm" onChange={(event) => setReceiptFile(event.target.files?.[0] || null)} /></label></div><div className="erp-dialog-actions"><Button variant="outline" onClick={() => setPaymentOpen(false)}>Cancelar</Button><Button disabled={saving || !canSettle} onClick={() => void savePayment()}>{saving ? <Loader2 className="size-4 animate-spin" /> : null}Confirmar recebimento</Button></div></DialogContent></Dialog>

    <Dialog open={historyOpen} onOpenChange={setHistoryOpen}><DialogContent className="max-w-5xl"><DialogHeader><DialogTitle>Histórico de recebimentos</DialogTitle></DialogHeader>{selected ? <ErpAttachments documento="conta_receber" registroId={selected.conta_id} canManage={access.can('erp.financeiro.gerenciar')} title="Anexos do título" /> : null}{selected && payments.length ? <ErpPaymentReceipts payments={payments} canManage={canSettle} /> : null}<div className="max-h-[60vh] overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Parcela</TableHead><TableHead>Conta / forma</TableHead><TableHead className="text-right">Principal</TableHead><TableHead className="text-right">Encargos</TableHead><TableHead className="text-right">Desconto</TableHead><TableHead className="text-right">Taxa</TableHead><TableHead className="text-right">Dinheiro</TableHead><TableHead>Situação</TableHead><TableHead className="w-12" /></TableRow></TableHeader><TableBody>{payments.length === 0 ? <TableRow><TableCell colSpan={10} className="h-24 text-center text-gray-500">Nenhum recebimento registrado.</TableCell></TableRow> : payments.map((payment) => { const reversed = Boolean(payment.estornado_em || payment.estorno_de_pagamento_id); return <TableRow key={payment.id}><TableCell>{dateLabel(payment.data_pagamento)}</TableCell><TableCell>{payment.numero_parcela}</TableCell><TableCell><p>{payment.conta_financeira || '-'}</p><p className="text-xs text-gray-500">{payment.metodo_pagamento || '-'}</p></TableCell><TableCell className="text-right">{currency(payment.valor)}</TableCell><TableCell className="text-right">{currency(payment.juros + payment.multa)}</TableCell><TableCell className="text-right">{currency(payment.desconto)}</TableCell><TableCell className="text-right">{currency(payment.taxa)}</TableCell><TableCell className="text-right font-medium">{currency(payment.valor_liquido)}</TableCell><TableCell><Badge variant="outline">{payment.estorno_de_pagamento_id ? 'Estorno' : payment.estornado_em ? 'Estornado' : 'Confirmado'}</Badge></TableCell><TableCell>{canReverse && !reversed ? <Button variant="ghost" size="icon" title="Estornar" disabled={saving} onClick={() => void reversePayment(payment)}><RotateCcw className="size-4" /></Button> : null}</TableCell></TableRow> })}</TableBody></Table></div></DialogContent></Dialog>
  </div>
}

function FormInput({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; type?: string }) { return <label className="grid gap-2"><span className="text-sm font-medium leading-none">{label}</span>{type === 'number' ? <ErpMoneyInput className="flex h-10 w-full rounded-md border-0 bg-gray-50 px-3 py-2 text-[15px] shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" value={value} onValue={onChange} /> : <Input type={type} value={value} onChange={(event) => onChange(event.target.value)} />}</label> }
function FormSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Option[] }) { return <label className="grid gap-2"><span className="text-sm font-medium leading-none">{label}</span><select value={value} className="h-10 rounded-md bg-gray-50 px-3 text-sm" onChange={(event) => onChange(event.target.value)}><option value="">Selecione</option>{options.map((option) => <option key={option.id} value={option.id}>{option.nome}</option>)}</select></label> }

const RECEIVABLE_FILTERS: ErpMoreFilter[] = [
  { id: 'status', label: 'Situação', options: [['aberto', 'Em aberto'], ['parcial', 'Recebido parcial'], ['vencido', 'Vencido'], ['pago', 'Recebido'], ['cancelado', 'Cancelado'], ['renegociado', 'Renegociado']] },
  { id: 'tipo_lancamento', label: 'Lançamento', options: [['efetivo', 'Efetivo'], ['previsao', 'Previsão']] },
  { id: 'recorrencia', label: 'Recorrência', multiple: true, options: recurrenceOptions() },
  { id: 'faixa_valor', label: 'Valor da parcela', multiple: true, options: valueRangeOptions() },
  { id: 'data_cadastro', label: 'Data de cadastro', options: createdRangeOptions() },
]

/** Filtros de "Mais filtros" que dependem dos cadastros da empresa (vários de uma vez). */
function catalogFilters(catalogs: { categories?: Array<{ id: string; nome: string }>; costCenters?: Array<{ id: string; nome: string }>; paymentMethods?: Array<{ id: string; nome: string }> }): ErpMoreFilter[] {
  const options = (list?: Array<{ id: string; nome: string }>) => (list ?? []).map(item => [item.id, item.nome] as [string, string])
  return [
    { id: 'categoria_id', label: 'Categoria', multiple: true, options: options(catalogs.categories) },
    { id: 'centro_custo_id', label: 'Centro de custo', multiple: true, options: options(catalogs.costCenters) },
    { id: 'metodo_pagamento_id', label: 'Forma de pagamento', multiple: true, options: options(catalogs.paymentMethods) },
  ].filter(filter => filter.options.length)
}
