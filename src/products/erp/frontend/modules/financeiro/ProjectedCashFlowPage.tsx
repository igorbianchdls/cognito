'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpSummaryStrip } from '@/products/erp/frontend/components/ErpSummaryStrip'
import { ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'

type Day = { data: string; entradas: number; saidas: number; saldo: number }
type Week = { inicio: string; entradas: number; saidas: number; saldo_final: number }
type Movement = { data: string; valor: number; origem: string; descricao: string; atrasado: boolean }
type Result = { hoje: string; ate: string; saldo_atual: number; saldo_final: number; entradas: number; saidas: number; primeiro_negativo: string | null; abaixo_minimo: string | null
  menor_saldo: { data: string; saldo: number }; vencidos: { receber: number; pagar: number }; dias: Day[]; semanas: Week[]; movimentos: Movement[] }
type Scenario = { dias: string; atraso_pct: string; atraso_dias: string; inadimplencia_pct: string; despesas_extra_pct: string; saldo_minimo: string }

const PRESETS: Record<string, Omit<Scenario, 'dias' | 'saldo_minimo'>> = {
  base: { atraso_pct: '0', atraso_dias: '30', inadimplencia_pct: '0', despesas_extra_pct: '0' },
  conservador: { atraso_pct: '20', atraso_dias: '30', inadimplencia_pct: '3', despesas_extra_pct: '5' },
  pessimista: { atraso_pct: '40', atraso_dias: '45', inadimplencia_pct: '8', despesas_extra_pct: '10' },
}
const ORIGINS: Record<string, string> = { receber: 'A receber', pagar: 'A pagar', repasse: 'Repasse', recorrencia: 'Recorrência' }

// Fluxo de caixa projetado: saldo das contas hoje + parcelas em aberto + repasses + recorrências futuras,
// com cenários de atraso, inadimplência e despesas a mais, e aviso do primeiro dia negativo.
export function ProjectedCashFlowPage() {
  const [preset, setPreset] = useState('base')
  const [scenario, setScenario] = useState<Scenario>({ dias: '90', saldo_minimo: '0', ...PRESETS.base })
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'semanas' | 'movimentos'>('semanas')

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const params = new URLSearchParams(Object.entries(scenario).map(([key, value]) => [key, value.replace(',', '.') || '0']))
    try { setData(await erpJson<Result>(`/api/erp/financeiro/fluxo-projetado?${params}`)) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível projetar o caixa.')) }
    finally { setLoading(false) }
  }, [scenario])
  useEffect(() => { const timer = setTimeout(() => void load(), 300); return () => clearTimeout(timer) }, [load])

  const update = (patch: Partial<Scenario>) => setScenario(current => ({ ...current, ...patch }))
  const choosePreset = (value: string) => { setPreset(value); if (PRESETS[value]) update(PRESETS[value]) }
  const minimum = Number(scenario.saldo_minimo.replace(',', '.')) || 0

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Financeiro" title="Fluxo de caixa projetado" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <div className="mx-5 mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-7 md:mx-8 lg:mx-10">
      <Field label="Horizonte"><ErpChoice label="Horizonte" value={scenario.dias} onChange={dias => update({ dias })} options={[['30', '30 dias'], ['60', '60 dias'], ['90', '90 dias'], ['120', '120 dias'], ['180', '180 dias']]} /></Field>
      <Field label="Cenário"><ErpChoice label="Cenário" value={preset} onChange={choosePreset} options={[['base', 'Base (sem ajuste)'], ['conservador', 'Conservador'], ['pessimista', 'Pessimista'], ['personalizado', 'Personalizado']]} /></Field>
      <Field label="Recebem atrasado (%)"><input className={inputClass} inputMode="decimal" value={scenario.atraso_pct} onChange={event => { setPreset('personalizado'); update({ atraso_pct: event.target.value }) }} /></Field>
      <Field label="Atraso (dias)"><input className={inputClass} inputMode="numeric" value={scenario.atraso_dias} onChange={event => { setPreset('personalizado'); update({ atraso_dias: event.target.value }) }} /></Field>
      <Field label="Inadimplência (%)"><input className={inputClass} inputMode="decimal" value={scenario.inadimplencia_pct} onChange={event => { setPreset('personalizado'); update({ inadimplencia_pct: event.target.value }) }} /></Field>
      <Field label="Despesas extras (%)"><input className={inputClass} inputMode="decimal" value={scenario.despesas_extra_pct} onChange={event => { setPreset('personalizado'); update({ despesas_extra_pct: event.target.value }) }} /></Field>
      <Field label="Saldo mínimo (R$)"><input className={inputClass} inputMode="decimal" value={scenario.saldo_minimo} onChange={event => update({ saldo_minimo: event.target.value })} /></Field>
    </div>
    <ErrorBanner error={error} />
    {data?.primeiro_negativo ? <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 md:mx-8 lg:mx-10">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>O saldo fica negativo em <strong>{dateLabel(data.primeiro_negativo)}</strong>. Menor saldo: {currency(data.menor_saldo.saldo)} em {dateLabel(data.menor_saldo.data)}. Antecipe recebimentos, renegocie pagamentos ou busque crédito antes dessa data.</span>
    </div> : data?.abaixo_minimo && minimum > 0 ? <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 md:mx-8 lg:mx-10">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>O saldo fica abaixo do mínimo de {currency(minimum)} em <strong>{dateLabel(data.abaixo_minimo)}</strong>.</span>
    </div> : null}
    <ErpSummaryStrip loading={loading && !data} cards={[
      { id: 'atual', label: 'Saldo hoje', value: currency(data?.saldo_atual) },
      { id: 'entradas', label: 'Entradas previstas', value: currency(data?.entradas), tone: 'success' },
      { id: 'saidas', label: 'Saídas previstas', value: currency(data?.saidas), tone: 'danger' },
      { id: 'final', label: `Saldo em ${data ? dateLabel(data.ate) : '—'}`, value: currency(data?.saldo_final), tone: (data?.saldo_final ?? 0) < 0 ? 'danger' : undefined },
      { id: 'menor', label: 'Menor saldo', value: currency(data?.menor_saldo.saldo), tone: (data?.menor_saldo.saldo ?? 0) < 0 ? 'danger' : undefined },
    ]} />
    {data && (data.vencidos.receber || data.vencidos.pagar) ? <p className="mx-5 mt-2 text-xs text-gray-500 md:mx-8 lg:mx-10">Vencidos entram como se fossem pagos/recebidos hoje: {currency(data.vencidos.receber)} a receber e {currency(data.vencidos.pagar)} a pagar.</p> : null}
    {data ? <BalanceChart days={data.dias} minimum={minimum} /> : loading ? <div className="flex h-48 items-center justify-center"><Loader2 className="size-5 animate-spin" /></div> : null}
    <div className="mx-5 mt-4 flex gap-2 md:mx-8 lg:mx-10">
      {(['semanas', 'movimentos'] as const).map(option => <button key={option} type="button" onClick={() => setView(option)} className={`rounded-md border px-3 py-1.5 text-sm ${view === option ? 'border-[#142000] bg-[#142000] text-white' : 'border-[#dfdfdc] bg-white'}`}>{option === 'semanas' ? 'Por semana' : 'Lançamentos'}</button>)}
    </div>
    <div className="mt-3 min-w-0 overflow-x-auto">
      {view === 'semanas' ? <Table className="erp-workspace-table min-w-[640px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Semana de</TableHead><TableHead className="text-right">Entradas</TableHead><TableHead className="text-right">Saídas</TableHead><TableHead className="text-right">Saldo no fim</TableHead></TableRow></TableHeader>
        <TableBody>{(data?.semanas ?? []).map(week => <TableRow key={week.inicio}>
          <TableCell>{dateLabel(week.inicio)}</TableCell><TableCell className="text-right tabular-nums text-emerald-700">{currency(week.entradas)}</TableCell>
          <TableCell className="text-right tabular-nums text-red-700">{currency(week.saidas)}</TableCell>
          <TableCell className={`text-right font-medium tabular-nums ${week.saldo_final < 0 ? 'text-red-700' : ''}`}>{currency(week.saldo_final)}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <Table className="erp-workspace-table min-w-[720px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Data</TableHead><TableHead>Descrição</TableHead><TableHead>Origem</TableHead><TableHead className="text-right">Valor</TableHead></TableRow></TableHeader>
        <TableBody>{(data?.movimentos ?? []).map((row, index) => <TableRow key={`${row.data}-${index}`}>
          <TableCell>{dateLabel(row.data)}</TableCell><TableCell>{row.descricao}{row.atrasado ? <span className="ml-1 text-xs text-amber-700">(vencido)</span> : null}</TableCell>
          <TableCell>{ORIGINS[row.origem] ?? row.origem}</TableCell>
          <TableCell className={`text-right tabular-nums ${row.valor < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{currency(row.valor)}</TableCell>
        </TableRow>)}</TableBody>
      </Table>}
    </div>
  </div>
}

function BalanceChart({ days, minimum }: { days: Day[]; minimum: number }) {
  const geometry = useMemo(() => {
    const values = days.map(day => day.saldo)
    const max = Math.max(...values, minimum, 0), min = Math.min(...values, 0)
    const span = max - min || 1
    const x = (index: number) => days.length < 2 ? 0 : index / (days.length - 1) * 100
    const y = (value: number) => 100 - (value - min) / span * 100
    return { path: days.map((day, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(day.saldo).toFixed(2)}`).join(' '), zero: y(0), minimumY: y(minimum), max, min }
  }, [days, minimum])
  if (!days.length) return null
  return <figure className="mx-5 mt-4 md:mx-8 lg:mx-10" aria-label="Saldo projetado por dia">
    <div className="relative h-48 rounded-md border border-[#e7e7e4] p-3">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
        <line x1="0" x2="100" y1={geometry.zero} y2={geometry.zero} stroke="#d4d4d0" strokeWidth="0.4" vectorEffect="non-scaling-stroke" />
        {minimum > 0 ? <line x1="0" x2="100" y1={geometry.minimumY} y2={geometry.minimumY} stroke="#f59e0b" strokeDasharray="2 2" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null}
        <path d={geometry.path} fill="none" stroke="#142000" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute left-3 top-1 text-[11px] text-gray-500">{currency(geometry.max)}</span>
      <span className="absolute bottom-1 left-3 text-[11px] text-gray-500">{currency(geometry.min)}</span>
    </div>
    <figcaption className="mt-1 flex justify-between text-[11px] text-gray-500"><span>{dateLabel(days[0].data)}</span><span>{dateLabel(days[days.length - 1].data)}</span></figcaption>
  </figure>
}

