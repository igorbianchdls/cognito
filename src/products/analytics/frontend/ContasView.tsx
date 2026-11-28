'use client'

// Contas (B2B): as empresas-clientes que usam o site ou o app (otto.empresa), com quantas pessoas, atividade nos
// últimos 30 dias e receita; a conta mostra as pessoas, as semanas de uso e a linha do tempo.
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { useLeitura } from './api'
import { Card, campoCls, haQuanto, Notice, quando, Tela, Vazio } from './ui'
import { nomeEvento } from './seletores'

type Conta = { conta: string; nome: string | null; pessoas: number; sessoes: number; eventos: number; ultima_vez: string; dias_ativos_30: number; receita: number }
type Detalhe = { conta: string; nome: string | null; dados: Record<string, unknown>; primeira_vez: string | null; pessoas: { pessoa: string; usuario: string | null; eventos: number; ultima_vez: string }[]
  eventos: { quando: string; evento: string; pagina: string | null; pessoa: string }[]; semanas: { semana: string; pessoas: number; eventos: number }[] }
const saude = (dias: number) => dias >= 12 ? ['Muito ativa', 'bg-[#e9f7ec] text-[#2f7a3a]'] : dias >= 4 ? ['Ativa', 'bg-[#eef4fc] text-[#2a78d6]'] : dias >= 1 ? ['Pouco ativa', 'bg-[#fff6e5] text-[#9a6200]'] : ['Parada', 'bg-[#fdf0f0] text-[#c92a2a]']

export function ContasView() {
  return <Tela title="Contas" subtitle="As empresas-clientes que usam seu produto (B2B).">{site => <Contas key={site.id} site={site.id} />}</Tela>
}

function Contas({ site }: { site: string }) {
  const [busca, setBusca] = useState(''), [b, setB] = useState('')
  const [aberta, setAberta] = useState<string | null>(null)
  useEffect(() => { const t = setTimeout(() => setB(busca), 300); return () => clearTimeout(t) }, [busca])
  const l = useLeitura<{ contas: Conta[] }>(`contas?propriedade=${site}&busca=${encodeURIComponent(b)}`)
  if (aberta) return <DetalheConta site={site} id={aberta} voltar={() => setAberta(null)} />
  if (l.erro) return <Notice tone="error">{l.erro}</Notice>
  if (!l.dados) return <div className="h-48 animate-pulse rounded-2xl bg-[#f0f0f0]" />
  if (!l.dados.contas.length && !b) return <Vazio titulo="Nenhuma conta ainda">Quando a pessoa entrar no seu sistema, chame <code>otto.empresa(&apos;id-da-empresa&apos;, {'{ nome: \'Acme\', plano: \'pro\' }'})</code>. Os eventos seguintes vão com a conta.</Vazio>
  return <div className="grid gap-3">
    <input aria-label="Buscar conta" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nome ou id…" className={`${campoCls} w-64`} />
    <Card className="p-0"><div className="overflow-x-auto"><table className="w-full min-w-[720px] text-[13px]">
      <thead><tr className="text-left text-[12px] text-[#888]">{['Conta', 'Situação', 'Pessoas', 'Dias ativos (30 d)', 'Sessões', 'Receita', 'Última vez'].map(h => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr></thead>
      <tbody>{l.dados.contas.map(c => { const [s, cor] = saude(c.dias_ativos_30); return <tr key={c.conta} className="cursor-pointer border-t border-[#f3f3f3] hover:bg-[#fafafa]" onClick={() => setAberta(c.conta)} data-conta>
        <td className="px-4 py-2.5"><span className="font-medium text-[#111]">{c.nome ?? c.conta}</span>{c.nome ? <span className="ml-2 font-mono text-[11px] text-[#999]">{c.conta}</span> : null}</td>
        <td className="px-4 py-2.5"><span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${cor}`}>{s}</span></td>
        <td className="px-4 py-2.5 tabular-nums">{c.pessoas}</td><td className="px-4 py-2.5 tabular-nums">{c.dias_ativos_30}</td><td className="px-4 py-2.5 tabular-nums">{c.sessoes}</td>
        <td className="px-4 py-2.5 tabular-nums">{c.receita ? c.receita.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'}</td><td className="px-4 py-2.5 text-[#555]">{haQuanto(c.ultima_vez)}</td>
      </tr> })}</tbody></table></div></Card>
  </div>
}

function DetalheConta({ site, id, voltar }: { site: string; id: string; voltar: () => void }) {
  const l = useLeitura<Detalhe>(`contas?propriedade=${site}&id=${encodeURIComponent(id)}`)
  if (l.erro) return <Notice tone="error">{l.erro}</Notice>
  if (!l.dados) return <div className="h-48 animate-pulse rounded-2xl bg-[#f0f0f0]" />
  const c = l.dados
  return <div className="grid gap-4">
    <div className="flex items-center gap-2"><button type="button" onClick={voltar} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">← Contas</button>
      <h2 className="text-[18px] font-semibold text-[#111]" data-conta-nome>{c.nome ?? c.conta}</h2>{c.primeira_vez ? <span className="text-[12px] text-[#888]">desde {quando(c.primeira_vez)}</span> : null}</div>
    <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className="grid gap-4">
        <Card title="Dados">{Object.keys(c.dados).length ? <dl className="grid grid-cols-[100px_1fr] gap-x-2 gap-y-1 text-[12.5px]">{Object.entries(c.dados).slice(0, 20).map(([k, v]) => <div key={k} className="contents"><dt className="truncate text-[#888]">{k}</dt><dd className="break-words">{String(v)}</dd></div>)}</dl> : <p className="text-[13px] text-[#888]">Sem dados (passe no otto.empresa).</p>}</Card>
        <Card title={`Pessoas (${c.pessoas.length})`}><ul className="grid gap-1.5">{c.pessoas.map(p => <li key={p.pessoa} className="flex items-center justify-between gap-2 text-[13px]">
          <Link href={`/analytics/pessoas/${encodeURIComponent(p.pessoa)}`} className="truncate font-medium text-[#111] hover:underline">{p.usuario ?? p.pessoa.slice(0, 14)}</Link><span className="shrink-0 text-[12px] text-[#888]">{haQuanto(p.ultima_vez)}</span></li>)}</ul></Card>
      </div>
      <div className="grid gap-4">
        <Card title="Uso por semana (12 semanas)"><div className="h-40"><ResponsiveContainer width="100%" height="100%"><BarChart data={c.semanas.map(s => ({ ...s, rotulo: s.semana.slice(8, 10) + '/' + s.semana.slice(5, 7) }))}>
          <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: '#888' }} axisLine={false} tickLine={false} /><Tooltip formatter={v => [Number(v).toLocaleString('pt-BR'), 'Pessoas']} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
          <Bar dataKey="pessoas" fill="#2a78d6" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
        <Card title="Linha do tempo"><ol className="grid max-h-[480px] gap-1 overflow-auto">{c.eventos.map((e, i) => <li key={i} className="flex items-baseline gap-2 text-[13px]">
          <span className="w-28 shrink-0 tabular-nums text-[11.5px] text-[#999]">{quando(e.quando)}</span><span className="font-medium">{nomeEvento(e.evento)}</span><span className="min-w-0 truncate text-[#777]">{e.pagina}</span></li>)}</ol></Card>
      </div>
    </div>
  </div>
}
