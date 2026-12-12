'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpEmptyState } from '@/products/erp/frontend/components/ErpListControls'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpSummaryStrip } from '@/products/erp/frontend/components/ErpSummaryStrip'
import { ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, percent } from './commercialUi'

type TeamRow = { posicao: number; vendedor_id: string; nome: string; vendido: number; vendas: number; meta: number | null; atingido_pct: number | null; comissao_prevista: number; comissao_paga: number }
type Panel = TeamRow & { ticket_medio: number; projecao_mes: number; falta_meta: number | null; comissao_media_pct: number | null; vendas_andamento: number; valor_andamento: number
  orcamentos_abertos: number; valor_orcamentos: number; por_dia: Array<{ data: string; total: number; vendas: number }>
  recentes: Array<{ id: string; numero: string; data_venda: string; total: number; status: string; tipo_documento: string; cliente: string }> }
type Result = { mes: string; hoje: string; vendedores: Array<{ id: string; nome: string }>; vendedor_id: string | null; eu: string | null; painel: Panel | null; equipe: TeamRow[] }

const shiftMonth = (month: string, offset: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7) }
const monthLabel = (month: string) => { const text = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`)); return text.charAt(0).toUpperCase() + text.slice(1) }
const STATUS: Record<string, string> = { rascunho: 'Em andamento', confirmada: 'Confirmada' }

// Painel do vendedor: meta do mês, quanto falta, projeção, comissão prevista e o que está em negociação.
// Abre no vendedor do usuário (cadastro de vendedor com o mesmo e-mail); quem gerencia escolhe outro.
export function SellerDashboardPage() {
  const [month, setMonth] = useState('')
  const [seller, setSeller] = useState('')
  const [data, setData] = useState<Result | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    const params = new URLSearchParams({ ...(month ? { mes: month } : {}), ...(seller ? { vendedor_id: seller } : {}) })
    try { const result = await erpJson<Result>(`/api/erp/vendas/painel-vendedor?${params}`); setData(result); if (!month) setMonth(result.mes); if (!seller && result.vendedor_id) setSeller(result.vendedor_id) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar o painel.')) }
    finally { setLoading(false) }
  }, [month, seller])
  useEffect(() => { void load() }, [load])

  const panel = data?.painel
  const progress = panel?.meta ? Math.min(100, panel.vendido / panel.meta * 100) : null
  const forecastProgress = panel?.meta ? Math.min(100, panel.projecao_mes / panel.meta * 100) : null
  const maxDay = Math.max(1, ...(panel?.por_dia ?? []).map(day => day.total))
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Vendas" title="Painel do vendedor" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <div className="mx-5 mt-4 flex flex-wrap items-end gap-3 md:mx-8 lg:mx-10">
      <Field label="Vendedor" className="w-72"><ErpChoice label="Vendedor" value={seller} onChange={setSeller} emptyLabel="Escolha o vendedor" options={(data?.vendedores ?? []).map(item => [item.id, `${item.nome}${item.id === data?.eu ? ' (você)' : ''}`] as [string, string])} /></Field>
      {month ? <div className="flex items-center gap-1" role="group" aria-label="Mês">
        <button type="button" aria-label="Mês anterior" className="rounded-md border border-[#dfdfdc] p-2" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="size-4" /></button>
        <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
        <button type="button" aria-label="Próximo mês" className="rounded-md border border-[#dfdfdc] p-2" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="size-4" /></button>
      </div> : null}
    </div>
    <ErrorBanner error={error} />
    {loading && !data ? <div className="flex h-40 items-center justify-center"><Loader2 className="size-5 animate-spin" /></div>
      : !panel ? <ErpEmptyState title={data?.vendedores.length ? 'Escolha um vendedor' : 'Nenhum vendedor cadastrado'} description={data?.vendedores.length ? 'O painel abre sozinho no seu vendedor quando o cadastro de vendedor tem o mesmo e-mail da sua conta.' : 'Cadastre os vendedores em Cadastros e defina as metas em Vendas › Metas.'} />
      : <>
        <ErpSummaryStrip cards={[
          { id: 'vendido', label: 'Vendido no mês', value: currency(panel.vendido), tone: 'success' },
          { id: 'meta', label: 'Meta', value: panel.meta ? currency(panel.meta) : 'Sem meta' },
          { id: 'falta', label: panel.falta_meta === 0 ? 'Meta batida' : 'Falta para a meta', value: panel.falta_meta == null ? '—' : currency(panel.falta_meta), tone: panel.falta_meta === 0 ? 'success' : undefined },
          { id: 'comissao', label: 'Comissão prevista', value: currency(panel.comissao_prevista) },
          { id: 'ticket', label: `Ticket médio (${panel.vendas} venda${panel.vendas === 1 ? '' : 's'})`, value: currency(panel.ticket_medio) },
        ]} />
        {panel.meta ? <section className="mx-5 mt-4 md:mx-8 lg:mx-10" aria-label="Progresso da meta">
          <div className="flex justify-between text-sm"><span>{percent(panel.atingido_pct)} da meta</span><span className="text-gray-500">Projeção do mês: {currency(panel.projecao_mes)} ({percent(Math.round((panel.projecao_mes / panel.meta) * 1000) / 10)})</span></div>
          <div className="relative mt-1 h-3 overflow-hidden rounded-full bg-[#ececea]">
            <div className="absolute inset-y-0 left-0 bg-[#dfe9b8]" style={{ width: `${forecastProgress}%` }} />
            <div className="absolute inset-y-0 left-0 bg-[#7fa600]" style={{ width: `${progress}%` }} />
          </div>
        </section> : null}
        <div className="mx-5 mt-4 grid gap-4 md:mx-8 md:grid-cols-3 lg:mx-10">
          <div className="rounded-md border border-[#e7e7e4] p-4"><div className="text-xs text-gray-500">Vendas em andamento</div><div className="mt-1 text-lg font-semibold">{panel.vendas_andamento} · {currency(panel.valor_andamento)}</div></div>
          <div className="rounded-md border border-[#e7e7e4] p-4"><div className="text-xs text-gray-500">Orçamentos abertos</div><div className="mt-1 text-lg font-semibold">{panel.orcamentos_abertos} · {currency(panel.valor_orcamentos)}</div></div>
          <div className="rounded-md border border-[#e7e7e4] p-4"><div className="text-xs text-gray-500">Comissão paga no mês</div><div className="mt-1 text-lg font-semibold">{currency(panel.comissao_paga)}{panel.comissao_media_pct != null ? <span className="ml-2 text-xs font-normal text-gray-500">média {percent(panel.comissao_media_pct)}</span> : null}</div></div>
        </div>
        {panel.por_dia.length ? <figure className="mx-5 mt-4 md:mx-8 lg:mx-10" aria-label="Vendido por dia">
          <figcaption className="mb-1 text-sm font-medium">Vendido por dia</figcaption>
          <div className="flex h-32 items-end gap-1 rounded-md border border-[#e7e7e4] p-3">
            {panel.por_dia.map(day => <div key={day.data} className="flex-1 rounded-t bg-[#7fa600]" style={{ height: `${Math.max(4, day.total / maxDay * 100)}%` }} title={`${dateLabel(day.data)}: ${currency(day.total)} (${day.vendas})`} />)}
          </div>
        </figure> : null}
        <section className="mx-5 mt-6 md:mx-8 lg:mx-10">
          <h2 className="mb-2 text-sm font-semibold">Últimas vendas e orçamentos</h2>
          <div className="overflow-x-auto"><Table className="erp-workspace-table min-w-[640px] border-b border-[#e7e7e4]">
            <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Número</TableHead><TableHead>Cliente</TableHead><TableHead>Data</TableHead><TableHead>Situação</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
            <TableBody>{panel.recentes.length ? panel.recentes.map(row => <TableRow key={row.id}>
              <TableCell>{row.numero}</TableCell><TableCell>{row.cliente}</TableCell><TableCell>{dateLabel(row.data_venda)}</TableCell>
              <TableCell>{row.tipo_documento === 'orcamento' ? 'Orçamento' : STATUS[row.status] ?? row.status}</TableCell><TableCell className="text-right tabular-nums">{currency(row.total)}</TableCell>
            </TableRow>) : <TableRow><TableCell colSpan={5} className="text-center text-sm text-gray-500">Nenhuma venda ainda.</TableCell></TableRow>}</TableBody>
          </Table></div>
        </section>
      </>}
    {data?.equipe.length ? <section className="mx-5 mt-6 pb-8 md:mx-8 lg:mx-10">
      <h2 className="mb-2 text-sm font-semibold">Equipe no mês</h2>
      <div className="overflow-x-auto"><Table className="erp-workspace-table min-w-[720px] border-b border-[#e7e7e4]">
        <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="w-10">#</TableHead><TableHead>Vendedor</TableHead><TableHead className="text-right">Vendido</TableHead><TableHead className="text-right">Meta</TableHead><TableHead className="text-right">Atingido</TableHead><TableHead className="text-right">Comissão prevista</TableHead></TableRow></TableHeader>
        <TableBody>{data.equipe.map(row => <TableRow key={row.vendedor_id} className={row.vendedor_id === data.vendedor_id ? 'bg-[#f6f9ea]' : 'cursor-pointer'} onClick={() => setSeller(row.vendedor_id)}>
          <TableCell>{row.posicao}</TableCell><TableCell className="font-medium">{row.nome}</TableCell><TableCell className="text-right tabular-nums">{currency(row.vendido)}</TableCell>
          <TableCell className="text-right tabular-nums">{row.meta ? currency(row.meta) : '—'}</TableCell><TableCell className="text-right tabular-nums">{row.atingido_pct == null ? '—' : percent(row.atingido_pct)}</TableCell>
          <TableCell className="text-right tabular-nums">{currency(row.comissao_prevista)}</TableCell>
        </TableRow>)}</TableBody>
      </Table></div>
    </section> : null}
  </div>
}
