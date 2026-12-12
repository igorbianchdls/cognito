'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpEmptyState, ErpFilterBar, ErpFilterField, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErrorBanner, currency, erpJson, errorMessage, percent } from '../vendas/commercialUi'

type Row = { produto_id: string; nome: string; codigo: string | null; unidade: string | null; classe: 'A' | 'B' | 'C'; faturamento: number; participacao: number; acumulado: number
  vendido: number; margem: number | null; saidas: number; saldo: number; valor_estoque: number; giro: number | null; cobertura_dias: number | null; parado: boolean }
type Summary = { produtos: number; faturamento: number; valor_estoque: number }
type Result = { dias: number; records: Row[]; resumo: { A: Summary; B: Summary; C: Summary; parados: number; valor_parado: number } }
const PERIODS: Array<[string, string]> = [['30', 'Últimos 30 dias'], ['60', 'Últimos 60 dias'], ['90', 'Últimos 90 dias'], ['180', 'Últimos 180 dias'], ['365', 'Últimos 12 meses']]
const qty = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const TONE = { A: 'success', B: 'warning', C: 'default' } as const

// Curva ABC pelo faturamento das vendas confirmadas, giro (saídas / estoque médio) e cobertura em dias.
export function StockAnalysisPage() {
  const [days, setDays] = useState('90')
  const [filter, setFilter] = useState('todos')
  const [query, setQuery] = useState('')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setData(await erpJson<Result>(`/api/erp/estoque/analise?dias=${days}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível calcular a análise do estoque.')) }
    finally { setLoading(false) }
  }, [days])
  useEffect(() => { void load() }, [load])
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase()
    return (data?.records ?? []).filter(row => (filter === 'todos' || (filter === 'parados' ? row.parado : row.classe === filter)) && (!term || `${row.nome} ${row.codigo ?? ''}`.toLowerCase().includes(term)))
  }, [data, filter, query])
  const summary = data?.resumo

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Estoque" title="Curva ABC e giro" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpFilterBar>
      <ErpFilterField label="Período"><ErpChoice label="Período" value={days} onChange={setDays} options={PERIODS} className="w-48" /></ErpFilterField>
      <ErpSearchField value={query} onChange={setQuery} label="Pesquisar produtos" placeholder="Buscar por nome ou código" />
    </ErpFilterBar>
    <ErpKpiCards activeId={filter} onSelect={setFilter} loading={loading && !data} cards={[
      { id: 'A', label: 'Classe A', value: currency(summary?.A.faturamento), count: summary?.A.produtos ?? 0, tone: 'success' },
      { id: 'B', label: 'Classe B', value: currency(summary?.B.faturamento), count: summary?.B.produtos ?? 0, tone: 'warning' },
      { id: 'C', label: 'Classe C', value: currency(summary?.C.faturamento), count: summary?.C.produtos ?? 0, tone: 'info' },
      { id: 'parados', label: 'Parados (estoque sem saída)', value: currency(summary?.valor_parado), count: summary?.parados ?? 0, tone: 'danger' },
      { id: 'todos', label: 'Todos', value: currency((summary?.A.faturamento ?? 0) + (summary?.B.faturamento ?? 0) + (summary?.C.faturamento ?? 0)), count: data?.records.length ?? 0 },
    ]} />
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">A: os produtos que somam 80% do faturamento; B: até 95%; C: o resto. Giro = saídas ÷ estoque médio no período; cobertura = quantos dias o saldo dura no ritmo das saídas.</p>
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[1100px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Produto</TableHead><TableHead>Classe</TableHead><TableHead className="text-right">Faturamento</TableHead><TableHead className="text-right">% / acumulado</TableHead><TableHead className="text-right">Margem</TableHead><TableHead className="text-right">Saídas</TableHead><TableHead className="text-right">Saldo</TableHead><TableHead className="text-right">Valor em estoque</TableHead><TableHead className="text-right">Giro</TableHead><TableHead className="text-right">Cobertura</TableHead></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={10} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !visible.length ? <TableRow><TableCell colSpan={10}><ErpEmptyState /></TableCell></TableRow>
          : visible.map(row => <TableRow key={row.produto_id}>
            <TableCell className="font-medium">{row.nome}{row.codigo ? <span className="ml-1 text-xs text-gray-500">{row.codigo}</span> : null}{row.parado ? <span className="ml-2"><ErpStatusBadge status="parado" label="Parado" tone="danger" /></span> : null}</TableCell>
            <TableCell><ErpStatusBadge status={row.classe} label={row.classe} tone={TONE[row.classe]} /></TableCell>
            <TableCell className="text-right tabular-nums">{currency(row.faturamento)}</TableCell>
            <TableCell className="text-right tabular-nums">{percent(row.participacao)} / {percent(row.acumulado)}</TableCell>
            <TableCell className="text-right tabular-nums">{row.margem == null ? '—' : percent(row.margem)}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(row.saidas)}</TableCell>
            <TableCell className="text-right tabular-nums">{qty(row.saldo)} {row.unidade ?? ''}</TableCell>
            <TableCell className="text-right tabular-nums">{currency(row.valor_estoque)}</TableCell>
            <TableCell className="text-right tabular-nums">{row.giro == null ? '—' : `${row.giro.toLocaleString('pt-BR')}×`}</TableCell>
            <TableCell className="text-right">{row.cobertura_dias == null ? '—' : `${row.cobertura_dias} dias`}</TableCell>
          </TableRow>)}
      </TableBody></Table></div>
  </div>
}
