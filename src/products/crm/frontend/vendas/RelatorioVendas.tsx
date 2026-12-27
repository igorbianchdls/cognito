'use client'
// Relatório de vendas do CRM (pela API): conversão por etapa, taxa de ganho, ciclo,
// ticket médio, vendedores e motivos de perda.
import { useState } from 'react'
import { Card, Notice } from '@/products/analytics/frontend/ui'
import { dinheiro, useCrm, useMembros } from '../api'

type Rel = { periodo: { de: string; ate: string }; funil: { id: string; nome: string } | null; observacao?: string
  resumo?: { negocios_criados: number; ganhos: number; perdidos: number; taxa_de_ganho?: number; valor_ganho: number; ticket_medio?: number; dias_ate_fechar?: number }
  conversao_por_etapa?: { etapa: string; chegaram: number; percentual: number }[]
  vendedores?: { responsavel_id: string; negocios_criados: number; ganhos: number; perdidos: number; valor_ganho: number; taxa_de_ganho?: number; atividades_concluidas: number }[]
  motivos_de_perda?: { motivo: string; negocios: number; valor: number }[] }
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const Barra = ({ p, cor = '#2563eb' }: { p: number; cor?: string }) => <span className="block h-2 rounded bg-[#f2f2f4]"><span className="block h-2 rounded" style={{ width: `${Math.min(100, Math.max(0, p))}%`, background: cor }} /></span>

export function RelatorioVendas() {
  const membros = useMembros()
  const nome = (id: string) => (id === 'ninguem' ? 'Sem responsável' : membros.find(m => m.id === id)?.name ?? 'Equipe')
  const [de, setDe] = useState(() => hoje().slice(0, 8) + '01'), [ate, setAte] = useState(hoje)
  const funis = useCrm<{ funis: { id: string; nome: string }[] }>('/funis')
  const [funil, setFunil] = useState('')
  const r = useCrm<Rel>('/relatorio/vendas', { de, ate, funil: funil || undefined })
  const d = r.dados
  return <div className="grid gap-4">
    <Card title="Vendas no período">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        <input type="date" value={de} onChange={e => setDe(e.target.value)} aria-label="De" className="h-8 rounded-lg border border-[#e2e2e2] px-2" /> até <input type="date" value={ate} onChange={e => setAte(e.target.value)} aria-label="Até" className="h-8 rounded-lg border border-[#e2e2e2] px-2" />
        <select value={funil} onChange={e => setFunil(e.target.value)} aria-label="Funil do relatório" className="h-8 rounded-lg border border-[#e2e2e2] px-2"><option value="">Primeiro funil</option>{funis.dados?.funis.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</select></div>
      {!d ? <Notice>{r.erro ?? 'Carregando…'}</Notice> : !d.resumo ? <p className="text-[13px] text-[#8e8e93]">{d.observacao}</p> : <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
          {[['Ganho', dinheiro(d.resumo.valor_ganho)], ['Taxa de ganho', d.resumo.taxa_de_ganho !== undefined ? `${d.resumo.taxa_de_ganho}%` : '—'], ['Ticket médio', d.resumo.ticket_medio ? dinheiro(d.resumo.ticket_medio) : '—'], ['Dias até fechar', d.resumo.dias_ate_fechar ?? '—']]
            .map(([k, v]) => <div key={k as string} className="rounded-lg border border-[#ececef] p-3"><p className="text-[12px] text-[#8e8e93]">{k}</p><p className="text-[18px] font-semibold">{v}</p></div>)}
        </div>
        <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#8e8e93]">Conversão por etapa ({d.resumo.negocios_criados} criados)</p>
          <ul className="grid gap-1.5 text-[13px]">{d.conversao_por_etapa!.map(e => <li key={e.etapa} className="grid grid-cols-[120px_1fr_90px] items-center gap-2"><span className="truncate">{e.etapa}</span><Barra p={e.percentual} /><span className="text-right">{e.chegaram} · {e.percentual}%</span></li>)}</ul></div>
        <div className="overflow-x-auto"><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#8e8e93]">Vendedores</p>
          <table className="w-full text-left text-[13px]"><thead className="text-[12px] text-[#8e8e93]"><tr><th className="py-1 font-medium">Pessoa</th><th className="py-1 text-right font-medium">Criados</th><th className="py-1 text-right font-medium">Ganhos</th><th className="py-1 text-right font-medium">Perdidos</th><th className="py-1 text-right font-medium">Taxa</th><th className="py-1 text-right font-medium">Valor</th><th className="py-1 text-right font-medium">Atividades</th></tr></thead>
            <tbody>{d.vendedores!.map(v => <tr key={v.responsavel_id} className="border-t border-[#f2f2f4]"><td className="py-1.5">{nome(v.responsavel_id)}</td><td className="py-1.5 text-right">{v.negocios_criados}</td><td className="py-1.5 text-right">{v.ganhos}</td><td className="py-1.5 text-right">{v.perdidos}</td>
              <td className="py-1.5 text-right">{v.taxa_de_ganho !== undefined ? `${v.taxa_de_ganho}%` : '—'}</td><td className="py-1.5 text-right font-medium">{dinheiro(v.valor_ganho)}</td><td className="py-1.5 text-right">{v.atividades_concluidas}</td></tr>)}</tbody></table></div>
        {d.motivos_de_perda!.length ? <div><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#8e8e93]">Motivos de perda</p>
          <ul className="grid gap-1 text-[13px]">{d.motivos_de_perda!.map(m => <li key={m.motivo} className="flex justify-between"><span>{m.motivo}</span><span>{m.negocios} · {dinheiro(m.valor)}</span></li>)}</ul></div> : null}
      </div>}
    </Card>
  </div>
}
