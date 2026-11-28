'use client'

// Explorações (as do GA): sobreposição de segmentos (quantas pessoas estão em cada combinação de até 3 segmentos) e a
// previsão de compra (quem tem mais chance de comprar nos próximos 7 dias, com os sinais que pesaram).
import Link from 'next/link'
import { useState } from 'react'
import type { Filtro } from '../shared/consulta'
import { api } from './api'
import { baixarCsv } from './exportar'
import { FiltrosEditor } from './seletores'
import { Card, campoCls, Notice, primario, secundario, Tela } from './ui'

type Sobre = { totais: number[]; regioes: { segmentos: number[]; pessoas: number }[] }
type Prev = { base_pct: number; historico: { p: number; c: number }; faixas: { alta: number; media: number; baixa: number }; pessoas: { pessoa: string; chance: number; sinais: string[]; ultima_vez: string }[] }
const CORES = ['#2a78d6', '#e8590c', '#2f9e44'], LETRAS = ['A', 'B', 'C']

export function ExploracoesView() {
  const [aba, setAba] = useState<'sobre' | 'prev'>('sobre')
  return <Tela title="Explorações" subtitle="Cruzar segmentos e prever quem vai comprar.">{site => <div className="grid gap-4">
    <div role="tablist" className="flex w-fit rounded-xl border border-[#e2e2e2] bg-white p-1">{([['sobre', 'Sobreposição de segmentos'], ['prev', 'Previsão de compra']] as const).map(([k, v]) =>
      <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={`h-8 rounded-lg px-3.5 text-[13px] font-medium ${aba === k ? 'bg-[#111] text-white' : 'text-[#555] hover:bg-[#f3f3f3]'}`}>{v}</button>)}</div>
    {aba === 'sobre' ? <Sobreposicao key={site.id} site={site.id} /> : <Previsao key={site.id} site={site.id} />}
  </div>}</Tela>
}

function Sobreposicao({ site }: { site: string }) {
  const [segs, setSegs] = useState<Filtro[][]>([[{ campo: 'aparelho', op: 'igual', valor: 'mobile' }], [{ campo: 'evento', op: 'igual', valor: 'compra' }]])
  const [dias, setDias] = useState(30)
  const [r, setR] = useState<Sobre | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const rodar = async () => { try { setErro(null); setR(await api<Sobre>('exploracoes', { json: { propriedade: site, tipo: 'sobreposicao', dias, segmentos: segs.map(s => s.filter(f => f.op === 'existe' || f.op === 'nao_existe' || f.valor)) } })) } catch (e) { setErro((e as Error).message) } }
  return <div className="grid gap-4">
    <div className="grid gap-3 md:grid-cols-3">{segs.map((s, i) => <Card key={i} className="grid gap-2" >
      <p className="flex items-center gap-2 text-[13px] font-semibold"><span className="grid size-6 place-items-center rounded-full text-[12px] text-white" style={{ background: CORES[i] }}>{LETRAS[i]}</span>Segmento {LETRAS[i]}
        {segs.length > 2 ? <button type="button" aria-label={`Tirar segmento ${LETRAS[i]}`} onClick={() => setSegs(segs.filter((_, k) => k !== i))} className="ml-auto text-[#999] hover:text-[#333]">×</button> : null}</p>
      <FiltrosEditor site={site} filtros={s} coortes={false} onChange={f => setSegs(segs.map((x, k) => k === i ? f : x))} />
    </Card>)}
      {segs.length < 3 ? <button type="button" onClick={() => setSegs([...segs, [{ campo: 'canal', op: 'igual', valor: 'Busca orgânica' }]])} className="grid min-h-24 place-items-center rounded-2xl border border-dashed border-[#d5d8dc] text-[13px] text-[#777] hover:bg-white">+ Segmento C</button> : null}</div>
    <div className="flex flex-wrap items-center gap-2"><select aria-label="Período" value={dias} onChange={e => setDias(Number(e.target.value))} className={campoCls}><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option></select>
      <button type="button" className={primario} onClick={() => void rodar()}>Cruzar</button></div>
    {erro ? <Notice tone="error">{erro}</Notice> : null}
    {r ? <Card className="grid gap-4 md:grid-cols-[minmax(0,320px)_1fr]" >
      <svg viewBox="0 0 300 220" className="w-full max-w-[320px]" role="img" aria-label="Diagrama dos segmentos">
        {(segs.length === 2 ? [[115, 110], [185, 110]] : [[115, 90], [185, 90], [150, 150]]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r={70} fill={CORES[i]} fillOpacity={0.18} stroke={CORES[i]} strokeWidth={2} />)}
        {(segs.length === 2 ? [[70, 115], [230, 115]] : [[75, 75], [225, 75], [150, 205]]).map(([x, y], i) => <text key={i} x={x} y={y} textAnchor="middle" fontSize={15} fontWeight={600} fill={CORES[i]}>{LETRAS[i]} · {r.totais[i]}</text>)}
      </svg>
      <table className="w-full self-start text-[13px]" data-sobreposicao><thead><tr className="text-left text-[12px] text-[#888]"><th className="pb-2 font-medium">Combinação</th><th className="pb-2 text-right font-medium">Pessoas</th></tr></thead>
        <tbody>{r.regioes.map(g => <tr key={g.segmentos.join('')} className="border-t border-[#f3f3f3]"><td className="py-2">{g.segmentos.length === 1 ? `Só ${LETRAS[g.segmentos[0]]}` : g.segmentos.map(i => LETRAS[i]).join(' e ')}</td><td className="py-2 text-right font-semibold tabular-nums">{g.pessoas}</td></tr>)}</tbody></table>
    </Card> : null}
  </div>
}

function Previsao({ site }: { site: string }) {
  const [r, setR] = useState<Prev | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [rodando, setRodando] = useState(false)
  const rodar = async () => { setRodando(true); try { setErro(null); setR(await api<Prev>('exploracoes', { json: { propriedade: site, tipo: 'previsao' } })) } catch (e) { setErro((e as Error).message) } finally { setRodando(false) } }
  return <div className="grid gap-4">
    <Card><p className="text-[13px] text-[#555]">Quem esteve no site nos últimos 28 dias recebe a chance de comprar nos próximos 7, com base no que o mesmo tipo de visitante fez no mês anterior (viu produto, pôs no carrinho, começou a pagar, quantas visitas, se já comprou). Usa o evento <code>compra</code>.</p>
      <button type="button" className={`${primario} mt-3`} onClick={() => void rodar()} disabled={rodando}>{rodando ? 'Calculando…' : 'Calcular'}</button></Card>
    {erro ? <Notice tone="error">{erro}</Notice> : null}
    {r ? <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{([['Chance alta (20%+)', r.faixas.alta, '#2f9e44'], ['Média (5–20%)', r.faixas.media, '#f08c00'], ['Baixa', r.faixas.baixa, '#888'], ['Taxa base', `${r.base_pct}%`, '#2a78d6']] as [string, string | number, string][]).map(([k, v, cor]) =>
        <Card key={k} className="p-4"><p className="text-[12.5px] text-[#666]">{k}</p><p className="mt-1 text-[24px] font-semibold tabular-nums" style={{ color: cor }} data-previsao>{v}</p></Card>)}</div>
      <Card className="p-0"><div className="flex items-center justify-between px-4 py-2.5"><p className="text-[14px] font-semibold">Pessoas com mais chance</p><button type="button" className={secundario} onClick={() => baixarCsv('previsao-compra', r.pessoas.map(p => ({ ...p, sinais: p.sinais.join(', ') })))}>CSV</button></div>
        <ul className="divide-y divide-[#f2f2f2]">{r.pessoas.slice(0, 50).map(p => <li key={p.pessoa} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
          <Link href={`/analytics/pessoas/${encodeURIComponent(p.pessoa)}`} className="w-40 shrink-0 truncate font-medium text-[#111] hover:underline">{p.pessoa.slice(0, 18)}</Link>
          <span className="h-2 w-24 shrink-0 overflow-hidden rounded-full bg-[#f1f3f5]"><span className="block h-full bg-[#2f9e44]" style={{ width: `${Math.min(100, p.chance * 2)}%` }} /></span>
          <b className="w-14 shrink-0 tabular-nums">{p.chance}%</b><span className="min-w-0 truncate text-[#777]">{p.sinais.join(' · ') || 'só navegou'}</span></li>)}</ul></Card>
      <p className="text-[11.5px] text-[#999]">Com base em {r.historico.p} pessoas do mês anterior, das quais {r.historico.c} compraram. Com pouco histórico a chance fica perto da taxa base.</p>
    </> : null}
  </div>
}
