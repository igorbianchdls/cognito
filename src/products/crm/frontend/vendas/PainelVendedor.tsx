'use client'
// Painel do vendedor (no CRM): o mês da pessoa nos negócios do CRM (ganhos, meta quando não há ERP, abertos com previsão no mês,
// atrasados) e, quando ela tem acesso ao ERP, as vendas de lá (vendido, meta, comissão prevista, orçamentos e o
// ranking da equipe). Uma chamada só: crm_painel_vendedor, que busca o ERP como a própria pessoa.
import { useState } from 'react'
import { Card, Notice, campoCls } from '@/products/analytics/frontend/ui'
import { dinheiro, data, useCrm, useMembros } from '../api'

type Equipe = { posicao: number; vendedor_id: string; nome: string; vendido: number; vendas: number; meta: number | null; atingido_pct: number | null; comissao_prevista: number }
type PainelErp = Equipe & { ticket_medio: number; projecao_mes: number; falta_meta: number | null; comissao_paga: number; vendas_andamento: number; valor_andamento: number
  orcamentos_abertos: number; valor_orcamentos: number; recentes: { id: string; numero: string; data_venda: string; total: number; status: string; tipo_documento: string; cliente: string }[] }
type Resultado = { mes: string; fonte_meta: 'erp' | 'crm'; aviso_erp?: string
  crm: { responsavel_id: string; meta?: number; negocios_ganhos: number; valor_ganho: number; percentual?: number; falta?: number
    abertos_no_mes: { negocios: number; valor: number; ponderado: number }; atrasados: { negocios: number; valor: number } }
  erp: { vendedores: { id: string; nome: string }[]; vendedor_id: string | null; eu: string | null; painel: PainelErp | null; equipe: Equipe[] } | null }

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const pct = (v?: number | null) => (v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)
const Numero = ({ rotulo, valor, sub }: { rotulo: string; valor: string; sub?: string }) =>
  <div className="rounded-lg border border-[#ececec] p-3"><div className="text-[12px] text-[#777]">{rotulo}</div><div className="mt-0.5 text-[18px] font-semibold tabular-nums">{valor}</div>{sub ? <div className="text-[12px] text-[#999]">{sub}</div> : null}</div>
const Barra = ({ p }: { p: number }) => <span className="block h-2 rounded bg-[#f2f2f4]"><span className="block h-2 rounded bg-[#2563eb]" style={{ width: `${Math.min(100, Math.max(0, p))}%` }} /></span>

export function PainelVendedor() {
  const membros = useMembros()
  const [mes, setMes] = useState(() => hoje().slice(0, 7))
  const [responsavel, setResponsavel] = useState('eu')
  const [vendedor, setVendedor] = useState('')
  const r = useCrm<Resultado>('/painel-vendedor', { mes, responsavel, vendedor_id: vendedor ? Number(vendedor) : undefined })
  const d = r.dados
  const c = d?.crm, e = d?.erp, p = e?.painel
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <input type="month" value={mes} onChange={ev => setMes(ev.target.value || hoje().slice(0, 7))} aria-label="Mês" className={campoCls} />
      <select value={responsavel} onChange={ev => setResponsavel(ev.target.value)} aria-label="Pessoa do CRM" className={campoCls}>
        <option value="eu">Eu</option>
        {membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      {e?.vendedores.length ? <select value={vendedor || e.vendedor_id || ''} onChange={ev => setVendedor(ev.target.value)} aria-label="Vendedor do ERP" className={campoCls}>
        <option value="">Vendedor do ERP</option>
        {e.vendedores.map(v => <option key={v.id} value={v.id}>{v.nome}{v.id === e.eu ? ' (você)' : ''}</option>)}
      </select> : null}
    </div>
    {!d ? <Notice tone={r.erro ? 'error' : 'muted'}>{r.erro ?? 'Carregando…'}</Notice> : <>
      <Card title="Negócios no CRM">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Numero rotulo="Ganho no mês" valor={dinheiro(c!.valor_ganho)} sub={`${c!.negocios_ganhos} negócio${c!.negocios_ganhos === 1 ? '' : 's'}`} />
          {d.fonte_meta === 'erp' ? null : <Numero rotulo="Meta" valor={c!.meta ? dinheiro(c!.meta) : 'Sem meta'} sub={c!.meta ? `${pct(c!.percentual)} · falta ${dinheiro(c!.falta)}` : undefined} />}
          <Numero rotulo="Abertos com previsão no mês" valor={dinheiro(c!.abertos_no_mes.valor)} sub={`${c!.abertos_no_mes.negocios} · ponderado ${dinheiro(c!.abertos_no_mes.ponderado)}`} />
          <Numero rotulo="Atrasados (previsão vencida)" valor={dinheiro(c!.atrasados.valor)} sub={`${c!.atrasados.negocios} negócio${c!.atrasados.negocios === 1 ? '' : 's'}`} />
        </div>
        {c!.meta ? <div className="mt-3"><Barra p={c!.percentual ?? 0} /></div> : null}
      </Card>
      <Card title="Vendas no ERP">
        {!e ? <Notice>{d.aviso_erp ?? 'Sem acesso ao ERP.'}</Notice>
          : !p ? <Notice>{e.vendedores.length ? 'Escolha o vendedor do ERP. O painel abre sozinho no seu quando o cadastro de vendedor tem o seu e-mail.' : 'Nenhum vendedor cadastrado no ERP.'}</Notice>
          : <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Numero rotulo="Vendido no mês" valor={dinheiro(p.vendido)} sub={`${p.vendas} venda${p.vendas === 1 ? '' : 's'} · ticket ${dinheiro(p.ticket_medio)}`} />
              <Numero rotulo="Meta" valor={p.meta ? dinheiro(p.meta) : 'Sem meta'} sub={p.meta ? `${pct(p.atingido_pct)} · ${p.falta_meta === 0 ? 'meta batida' : `falta ${dinheiro(p.falta_meta)}`}` : undefined} />
              <Numero rotulo="Projeção do mês" valor={dinheiro(p.projecao_mes)} />
              <Numero rotulo="Comissão prevista" valor={dinheiro(p.comissao_prevista)} sub={`paga ${dinheiro(p.comissao_paga)}`} />
              <Numero rotulo="Vendas em andamento" valor={dinheiro(p.valor_andamento)} sub={String(p.vendas_andamento)} />
              <Numero rotulo="Orçamentos abertos" valor={dinheiro(p.valor_orcamentos)} sub={String(p.orcamentos_abertos)} />
            </div>
            {p.meta ? <Barra p={p.atingido_pct ?? 0} /> : null}
            {p.recentes.length ? <table className="w-full text-[13px]"><thead><tr className="text-left text-[#777]"><th className="py-1">Número</th><th>Cliente</th><th>Data</th><th className="text-right">Total</th></tr></thead>
              <tbody>{p.recentes.map(v => <tr key={v.id} className="border-t border-[#f0f0f0]"><td className="py-1">{v.tipo_documento === 'orcamento' ? 'Orçamento ' : ''}{v.numero}</td><td>{v.cliente}</td><td>{data(v.data_venda)}</td><td className="text-right tabular-nums">{dinheiro(v.total)}</td></tr>)}</tbody></table> : null}
          </div>}
      </Card>
      {e?.equipe.length ? <Card title="Equipe no mês (ERP)">
        <table className="w-full text-[13px]"><thead><tr className="text-left text-[#777]"><th className="w-8 py-1">#</th><th>Vendedor</th><th className="text-right">Vendido</th><th className="text-right">Meta</th><th className="text-right">Atingido</th><th className="text-right">Comissão</th></tr></thead>
          <tbody>{e.equipe.map(v => <tr key={v.vendedor_id} onClick={() => setVendedor(v.vendedor_id)} className={`cursor-pointer border-t border-[#f0f0f0] ${v.vendedor_id === e.vendedor_id ? 'bg-[#f3f7ff]' : ''}`}>
            <td className="py-1">{v.posicao}</td><td className="font-medium">{v.nome}</td><td className="text-right tabular-nums">{dinheiro(v.vendido)}</td><td className="text-right tabular-nums">{v.meta ? dinheiro(v.meta) : '—'}</td>
            <td className="text-right tabular-nums">{pct(v.atingido_pct)}</td><td className="text-right tabular-nums">{dinheiro(v.comissao_prevista)}</td></tr>)}</tbody></table>
      </Card> : null}
    </>}
  </div>
}
