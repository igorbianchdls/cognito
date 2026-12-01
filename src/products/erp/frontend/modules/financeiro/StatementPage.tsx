'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpPagination } from '@/products/erp/frontend/components/ErpPagination'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpMonthField, ErpSearchField, ErpSelectField, ErpSelectionBar, ErpTotalsFooter, appendFilterParams, monthBounds, type ErpFilterValues, type ErpMoreFilter } from '@/products/erp/frontend/components/ErpListControls'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { erpClientMonthStart } from '@/products/erp/frontend/services/erpTimeZone'
import { listKpiCards, type KpiValues } from '@/products/erp/shared/listKpis'

type Line = { id: string; natureza: string; data: string; descricao: string; categoria: string; entidade: string; conta_financeira: string; status: string; valor: number; saldo: number; parcela: number }
const currency = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
const dateLabel = (value: string) => value ? value.split('-').reverse().join('/') : '—'
const FILTERS: ErpMoreFilter[] = [{ id: 'tipo', label: 'Tipo', options: [['receita', 'Receitas'], ['despesa', 'Despesas']] }]

/** Extrato de movimentações: receitas e despesas do período numa lista só, com o saldo acumulado. */
export function StatementPage() {
  const [period, setPeriod] = useState(() => erpClientMonthStart())
  const [query, setQuery] = useState('')
  const [account, setAccount] = useState('')
  const [accounts, setAccounts] = useState<Array<{ id: string; nome: string }>>([])
  const [moreFilters, setMoreFilters] = useState<ErpFilterValues>({})
  const [kpi, setKpi] = useState('todos')
  const [kpis, setKpis] = useState<KpiValues | null>(null)
  const [records, setRecords] = useState<Line[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    void fetch('/api/erp/vendas/catalogos', { cache: 'no-store' }).then(response => parseErpResponse<{ financialAccounts: Array<{ id: string; nome: string }> }>(response))
      .then(body => setAccounts(body.financialAccounts ?? [])).catch(() => undefined)
  }, [])

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '50' })
      if (query) params.set('query', query)
      const range = monthBounds(period)
      params.set('filter.data_inicio', range.start); params.set('filter.data_fim', range.end)
      if (account) params.set('filter.conta_financeira_id', account)
      appendFilterParams(params, moreFilters)
      if (kpi !== 'todos') params.set('filter.kpi', kpi)
      const body = await parseErpResponse<{ records: Line[]; total: number; kpis?: KpiValues }>(await fetch(`/api/erp/extrato?${params}`, { cache: 'no-store' }))
      setRecords(body.records); setTotal(body.total); setKpis(body.kpis ?? null)
    } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar o extrato.') }
    finally { setLoading(false) }
  }, [account, kpi, moreFilters, page, period, query])
  useEffect(() => { void load() }, [load])

  const range = monthBounds(period)
  return <div className="flex min-h-full flex-col bg-white">
    <ErpWorkspaceHeader section="Financeiro" title="Extrato de movimentações" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: 'Imprimir', onClick: () => window.print() }]} />
    <ErpFilterBar more={{ filters: FILTERS, values: moreFilters, onChange: values => { setMoreFilters(values); setPage(1) } }}>
      <ErpMonthField month={period} onChange={month => { setPeriod(month); setPage(1) }} />
      <ErpSearchField value={query} onChange={value => { setQuery(value); setPage(1) }} />
      <ErpSelectField label="Conta" value={account} options={accounts.map(item => [item.id, item.nome])} onChange={value => { setAccount(value); setPage(1) }} />
    </ErpFilterBar>
    <ErpKpiCards loading={!kpis} activeId={kpi} onSelect={id => { setKpi(id); setPage(1) }}
      cards={listKpiCards('extrato', kpis).map(card => ({ ...card, label: card.label.replace(' (R$)', ''), value: currency(card.amount) }))} />
    <ErpSelectionBar count={0}><span className="ml-auto">{total ? (page - 1) * 50 + 1 : 0}–{Math.min(page * 50, total)} de {total}</span></ErpSelectionBar>
    {error ? <div role="alert" className="mx-5 mt-4 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[14px] text-rose-700 md:mx-8 lg:mx-10">{error}</div> : null}
    <div className="min-h-[300px] flex-1 overflow-x-auto">
      <Table className="erp-workspace-table min-w-[900px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]">
          <TableHead>Data</TableHead><TableHead>Resumo do lançamento</TableHead><TableHead>Situação</TableHead>
          <TableHead className="text-right">Valor (R$)</TableHead><TableHead className="text-right">Saldo (R$)</TableHead>
        </TableRow></TableHeader>
        <TableBody>{loading ? <TableRow><TableCell colSpan={5} className="h-32 text-center text-[#777]"><Loader2 className="mx-auto mb-2 size-5 animate-spin" />Carregando</TableCell></TableRow>
          : records.length === 0 ? <TableRow><TableCell colSpan={5}><ErpEmptyState /></TableCell></TableRow>
          : records.map(line => <TableRow key={line.id}>
            <TableCell className="whitespace-nowrap">{dateLabel(line.data)}</TableCell>
            <TableCell><p className="font-medium text-[#252525]">{line.descricao}{line.parcela > 1 ? ` · parcela ${line.parcela}` : ''}</p>
              <p className="mt-0.5 text-[12px] text-[#7a7a7a]">{[line.categoria, line.entidade, line.conta_financeira].filter(Boolean).join(' · ')}</p></TableCell>
            <TableCell><ErpStatusBadge status={line.status} /></TableCell>
            <TableCell className={`text-right tabular-nums ${line.valor < 0 ? 'text-[#d44c47]' : ''}`}>{currency(line.valor)}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(line.saldo)}</TableCell>
          </TableRow>)}</TableBody>
      </Table>
      {kpis ? <ErpTotalsFooter title="Totais do período" subtitle={`${dateLabel(range.start)} a ${dateLabel(range.end)}`} items={[{ label: 'Valor total do período (R$)', value: currency(kpis.todos?.valor ?? 0) }]} /> : null}
      <div className="px-5 py-3 md:px-8 lg:px-10"><ErpPagination page={page} pageSize={50} total={total} onPageChange={setPage} /></div>
    </div>
  </div>
}
