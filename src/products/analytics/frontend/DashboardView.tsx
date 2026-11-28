'use client'

// Visão geral (o lado Google Analytics): totais com a variação contra o período anterior, visitantes por dia com
// anotações, e as abas Aquisição (canais, origens, campanhas), Comportamento (páginas, entradas, buscas, saídas),
// Público (novos e recorrentes, cidades, aparelhos), Loja (receita, produtos, funil de compra) e Atribuição.
// Vale para um site ou para todos, com segmento (filtros) e exportação em CSV ou PDF.
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Filtro } from '../shared/consulta'
import { apagar, salvar, useConsulta, useLeitura, useLista } from './api'
import { baixarCsv } from './exportar'
import { duracao, GraficoFunil } from './graficos'
import { noPeriodo } from './insights'
import type { Property } from './properties'
import { useProperties } from './properties'
import { useReport } from './reports'
import { FiltrosEditor } from './seletores'
import { Card, campoCls, haQuanto, NoProperty, Notice, Page, Periodo, secundario } from './ui'

type Totais = { visitantes: number; sessoes: number; paginas: number; paginas_por_sessao: number | null; rejeicao: number | null; duracao_media_s: number | null
  engajadas: number; taxa_engajamento: number | null; tempo_engajado_s: number | null; sessoes_novas: number; sessoes_recorrentes: number; compras: number; receita: number }
type Linha = Record<string, unknown>
type Coluna = { k: string; rotulo: string; tipo?: 'num' | 'pct' | 'moeda' | 'tempo' | 'texto'; barra?: boolean }
const dia = (d: string) => { const [, m, x] = d.split('-'); return `${x}/${m}` }
const num = (n: unknown) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const moeda = (n: unknown) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const valor = (v: unknown, tipo: Coluna['tipo']) => tipo === 'pct' ? (v == null ? '—' : `${num(v)}%`) : tipo === 'moeda' ? moeda(v) : tipo === 'tempo' ? duracao(v == null ? null : Number(v)) : tipo === 'texto' ? String(v ?? '—') : num(v)

const ABAS = ['Visão geral', 'Aquisição', 'Comportamento', 'Público', 'Loja', 'Atribuição'] as const
type Aba = typeof ABAS[number]

/** Uma tabela com barra de proporção na primeira métrica e botão de CSV. */
function Tabela({ titulo, nome, linhas, colunas, vazio = 'Sem dados no período.', limite = 10 }: { titulo: string; nome: string; linhas: Linha[] | null; colunas: Coluna[]; vazio?: string; limite?: number }) {
  const [todas, setTodas] = useState(false)
  const barra = colunas.find(c => c.barra)
  const max = barra && linhas ? Math.max(...linhas.map(l => Number(l[barra.k]) || 0), 1) : 1
  const mostrar = linhas ? (todas ? linhas : linhas.slice(0, limite)) : null
  return <Card className="min-w-0">
    <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-[14px] font-semibold text-[#111]">{titulo}</h2>
      {linhas?.length ? <button type="button" onClick={() => baixarCsv(`${nome}`, linhas)} className="rounded-md px-1.5 py-0.5 text-[12px] text-[#888] hover:bg-[#f3f3f3] hover:text-[#333] print:hidden" aria-label={`Baixar ${titulo} em CSV`}>CSV</button> : null}</div>
    {!mostrar ? <div className="h-24 animate-pulse rounded-lg bg-[#f5f5f5]" /> : !mostrar.length ? <p className="text-[13px] text-[#888]">{vazio}</p> : <div className="overflow-x-auto">
      <table className="w-full text-[13px]" data-tabela={nome}>
        <thead><tr className="text-left text-[12px] text-[#888]">{colunas.map((c, i) => <th key={c.k} className={`pb-2 font-medium ${i ? 'pl-3 text-right' : ''}`}>{c.rotulo}</th>)}</tr></thead>
        <tbody>{mostrar.map((l, n) => <tr key={n} className="border-t border-[#f3f3f3]">{colunas.map((c, i) => i === 0
          ? <td key={c.k} className="relative max-w-[260px] py-2 pr-3">{barra ? <span aria-hidden className="absolute inset-y-1 left-0 rounded-[4px] bg-[#2a78d6]/10" style={{ width: `${(Number(l[barra.k]) || 0) / max * 100}%` }} /> : null}
            <span className="relative block truncate text-[#222]" title={String(l[c.k] ?? '')}>{String(l[c.k] ?? '—')}</span></td>
          : <td key={c.k} className="whitespace-nowrap py-2 pl-3 text-right tabular-nums text-[#333]">{valor(l[c.k], c.tipo)}</td>)}</tr>)}</tbody>
      </table>
      {linhas && linhas.length > limite ? <button type="button" onClick={() => setTodas(!todas)} className="mt-2 text-[12.5px] font-medium text-[#2a78d6] print:hidden">{todas ? 'Mostrar menos' : `Ver todas (${linhas.length})`}</button> : null}
    </div>}
  </Card>
}

function Variacao({ agora, antes, inverter }: { agora: number | null | undefined; antes: number | null | undefined; inverter?: boolean }) {
  if (agora == null || !antes) return null
  const v = Math.round((agora - antes) / antes * 1000) / 10
  if (!isFinite(v) || v === 0) return <span className="text-[11.5px] text-[#999]">= período anterior</span>
  const bom = inverter ? v < 0 : v > 0
  return <span className={`text-[11.5px] font-medium ${bom ? 'text-[#2f9e44]' : 'text-[#e03131]'}`}>{v > 0 ? '▲' : '▼'} {Math.abs(v).toLocaleString('pt-BR')}%</span>
}

export function DashboardView() {
  const props = useProperties()
  const [escopo, setEscopo] = useState<string | null>(null)
  const [days, setDays] = useState(30)
  const [aba, setAba] = useState<Aba>('Visão geral')
  const [filtros, setFiltros] = useState<Filtro[]>([])
  const [segmento, setSegmento] = useState(false)
  if (props.error) return <Page title="Visão geral"><Notice tone="error">{props.error}</Notice></Page>
  if (!props.list) return <Page title="Visão geral"><div className="grid gap-3" aria-busy="true">{[0, 1, 2].map(i => <div key={i} className="h-24 animate-pulse rounded-2xl bg-[#f0f0f0]" />)}</div></Page>
  if (!props.current) return <Page title="Visão geral"><NoProperty /></Page>
  const site = escopo ?? props.current.id
  const validos = filtros.filter(f => f.campo === 'coorte' ? false : f.op === 'existe' || f.op === 'nao_existe' || Boolean(f.valor?.trim()))
  return <Page title="Visão geral" subtitle="Quem visita, de onde vem, o que faz e quanto rende." actions={<div className="flex flex-wrap items-center gap-2 print:hidden">
    <select aria-label="Site ou app" value={site} onChange={e => { if (e.target.value === 'todos') setEscopo('todos'); else { setEscopo(null); props.setSelected(e.target.value) } }} className={campoCls}>
      {props.list.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}{props.list.length > 1 ? <option value="todos">Todos os sites</option> : null}</select>
    <Periodo dias={days} onDias={setDays} />
    <button type="button" onClick={() => setSegmento(!segmento)} aria-pressed={segmento || validos.length > 0} className={`${secundario} ${validos.length ? 'border-[#2a78d6] text-[#2a78d6]' : ''}`}>Segmento{validos.length ? ` (${validos.length})` : ''}</button>
    <button type="button" onClick={() => window.print()} className={secundario}>PDF</button>
  </div>}>
    {segmento ? <Card className="mb-4 print:hidden"><p className="mb-2 text-[12.5px] text-[#666]">Mostrar só as visitas que atendem (ex.: Canal é Busca orgânica, Aparelho é mobile, Cidade é São Paulo):</p>
      <FiltrosEditor site={props.current.id} filtros={filtros} onChange={setFiltros} coortes={false} /></Card> : null}
    <div role="tablist" aria-label="Relatórios" className="mb-4 flex w-full gap-1 overflow-x-auto border-b border-[#ececec] print:hidden">
      {ABAS.map(a => <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)}
        className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-[13.5px] font-medium ${aba === a ? 'border-[#111] text-[#111]' : 'border-transparent text-[#777] hover:text-[#111]'}`}>{a}</button>)}
    </div>
    <Relatorios key={`${site}:${aba}`} site={site} sites={props.list} atual={props.current} days={days} aba={aba} filtros={validos} />
  </Page>
}

function Relatorios({ site, atual, days, aba, filtros }: { site: string; sites: Property[]; atual: Property; days: number; aba: Aba; filtros: Filtro[] }) {
  const extra: Record<string, string> = filtros.length ? { filtros: JSON.stringify(filtros) } : {}
  const r = <R,>(nome: string, mais: Record<string, string> = {}) => useReport<R>(nome, site, days, { ...extra, ...mais }) // eslint-disable-line react-hooks/rules-of-hooks
  if (aba === 'Visão geral') return <Geral site={site} atual={atual} days={days} extra={extra} />
  if (aba === 'Aquisição') return <Aquisicao r={r} />
  if (aba === 'Comportamento') return <Comportamento r={r} />
  if (aba === 'Público') return <Publico r={r} />
  if (aba === 'Loja') return <Loja r={r} site={site} days={days} />
  return <Atribuicao site={site} days={days} extra={extra} />
}
type R = <T>(nome: string, mais?: Record<string, string>) => ReturnType<typeof useReport<T>>

function Agora({ site }: { site: string }) {
  const agora = useReport<{ pessoas: number }>('agora', site, 1, {}, 30000)
  const n = agora.rows?.[0]?.pessoas
  return <Link href="/analytics/tempo-real" className="inline-flex items-center gap-2 rounded-full border border-[#e6efe6] bg-[#f4faf4] px-3 py-1 text-[12.5px] font-medium text-[#2f7a3a] hover:bg-[#eaf6ea]" data-agora>
    <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#2f9e44] opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-[#2f9e44]" /></span>
    {n == null ? '…' : `${num(n)} ${n === 1 ? 'pessoa' : 'pessoas'} agora`}
  </Link>
}

type Anotacao = { id: string; dia: string; texto: string }
function Geral({ site, atual, days, extra }: { site: string; atual: Property; days: number; extra: Record<string, string> }) {
  const todos = site === 'todos'
  const inst = useLeitura<{ ultimo_evento: string | null }>(todos ? null : `catalogo?propriedade=${site}&tipo=instalacao`)
  const t = useReport<Totais>('totais', site, days, extra), antes = useReport<Totais>('totais', site, days, { ...extra, anterior: '1' })
  const serie = useReport<{ dia: string; visitantes: number; sessoes: number; paginas: number }>('resumo', site, days, extra)
  const canais = useReport<Linha>('canais', site, days, extra)
  const paginas = useReport<Linha>('paginas', site, days, extra)
  const anot = useLista<Anotacao>('anotacoes', todos ? null : site)
  const [nova, setNova] = useState<{ dia: string; texto: string } | null>(null)
  if (t.error) return <Notice tone="error">{t.error}</Notice>
  if (inst.dados && !inst.dados.ultimo_evento) return <Card>
    <p className="text-[16px] font-semibold text-[#111]">Esperando o primeiro evento de {atual.name}</p>
    <p className="mt-1 text-[13.5px] text-[#555]">Cole o código do site antes de <code>&lt;/head&gt;</code> e abra uma página: em segundos a visita aparece aqui.</p>
    <div className="mt-4"><Link href="/analytics/sites" className="inline-flex h-9 items-center rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Ver o código</Link></div>
  </Card>
  const a = t.rows?.[0], b = antes.rows?.[0]
  const cards: [string, ReactNode, keyof Totais, string?, boolean?][] = [
    ['Visitantes', a ? num(a.visitantes) : '—', 'visitantes'], ['Sessões', a ? num(a.sessoes) : '—', 'sessoes'],
    ['Taxa de engajamento', a?.taxa_engajamento != null ? `${num(a.taxa_engajamento)}%` : '—', 'taxa_engajamento', 'sessões com 10 s+, 2 páginas+ ou compra'],
    ['Tempo engajado', a ? duracao(a.tempo_engajado_s) : '—', 'tempo_engajado_s', 'médio por sessão, com a aba visível'],
    ['Páginas vistas', a ? num(a.paginas) : '—', 'paginas'], ['Rejeição', a?.rejeicao != null ? `${num(a.rejeicao)}%` : '—', 'rejeicao', 'uma página e sem engajar', true],
    ['Novos', a ? num(a.sessoes_novas) : '—', 'sessoes_novas', 'sessões de quem veio pela 1ª vez'], ['Receita', a ? moeda(a.receita) : '—', 'receita', a ? `${num(a.compras)} compras` : undefined],
  ]
  const datas = new Set(serie.rows?.map(s => s.dia))
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center gap-3"><Agora site={site} />{inst.dados?.ultimo_evento ? <span className="text-[12.5px] text-[#888]">Último evento {haQuanto(inst.dados.ultimo_evento)}</span> : null}
      <span className="text-[12.5px] text-[#888]">Variação contra os {days} dias anteriores</span></div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {cards.map(([label, v, k, dica, inv]) => <Card key={label} className="p-4"><p className="text-[12.5px] text-[#6b6b6b]">{label}</p>
        <p className="mt-1 text-[24px] font-semibold tabular-nums tracking-[-0.02em] text-[#111]" data-total>{v}</p>
        <div className="flex flex-wrap items-center gap-x-2"><Variacao agora={a?.[k] as number} antes={b?.[k] as number} inverter={inv} />{dica ? <span className="text-[11.5px] text-[#999]">{dica}</span> : null}</div></Card>)}
    </div>
    <Card>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 className="text-[14px] font-semibold text-[#111]">Visitantes por dia</h2>
        <span className="flex gap-1 print:hidden">{serie.rows?.length ? <button type="button" onClick={() => baixarCsv('visitantes-por-dia', serie.rows)} className="rounded-md px-1.5 py-0.5 text-[12px] text-[#888] hover:bg-[#f3f3f3]">CSV</button> : null}
          {!todos ? <button type="button" onClick={() => setNova({ dia: new Date().toISOString().slice(0, 10), texto: '' })} className="rounded-md px-1.5 py-0.5 text-[12px] font-medium text-[#2a78d6] hover:bg-[#f0f6fd]">+ Anotação</button> : null}</span></div>
      {nova ? <form className="mb-3 flex flex-wrap items-center gap-2" onSubmit={async e => { e.preventDefault(); if (!nova.texto.trim()) return; await salvar('anotacoes', { property_id: site, ...nova }).catch(() => undefined); setNova(null); await anot.recarregar() }}>
        <input type="date" aria-label="Dia da anotação" value={nova.dia} onChange={e => setNova({ ...nova, dia: e.target.value })} className={campoCls} />
        <input aria-label="Texto da anotação" autoFocus value={nova.texto} maxLength={200} onChange={e => setNova({ ...nova, texto: e.target.value })} placeholder="Ex.: lançamos a campanha de Natal" className={`${campoCls} min-w-0 flex-1`} />
        <button type="submit" className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Anotar</button><button type="button" onClick={() => setNova(null)} className={secundario}>Cancelar</button></form> : null}
      {!serie.rows ? <div className="h-64 animate-pulse rounded-xl bg-[#f5f5f5]" /> : !serie.rows.length ? <p className="text-[13px] text-[#888]">Sem visitas no período.</p> : (
        <div className="h-64" role="img" aria-label={`Visitantes por dia, ${serie.rows.length} dias`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={serie.rows} margin={{ top: 16, right: 8, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} stroke="#f0f0f0" />
              <XAxis dataKey="dia" tickFormatter={dia} tick={{ fontSize: 12, fill: '#888' }} axisLine={false} tickLine={false} minTickGap={24} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#888' }} axisLine={false} tickLine={false} width={44} />
              <Tooltip labelFormatter={l => { const n = anot.itens?.filter(x => x.dia === String(l)).map(x => x.texto).join(' · '); return `${dia(String(l))}${n ? ` — ${n}` : ''}` }}
                formatter={(v, n) => [num(v), n === 'visitantes' ? 'Visitantes' : 'Sessões']} contentStyle={{ borderRadius: 10, border: '1px solid #ececec', fontSize: 13 }} />
              {anot.itens?.filter(x => datas.has(x.dia)).map(x => <ReferenceLine key={x.id} x={x.dia} stroke="#e8590c" strokeDasharray="3 3" label={{ value: '●', position: 'top', fill: '#e8590c', fontSize: 10 }} />)}
              <Line type="monotone" dataKey="visitantes" stroke="#2a78d6" strokeWidth={2} dot={serie.rows.length < 3} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} />
              <Line type="monotone" dataKey="sessoes" stroke="#2a78d6" strokeOpacity={0.35} strokeWidth={1.5} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>)}
      {anot.itens?.length ? <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Anotações">{anot.itens.slice(0, 8).map(x => <li key={x.id} className="inline-flex items-center gap-1 rounded-full bg-[#fff4ec] px-2.5 py-0.5 text-[12px] text-[#a34a0b]" data-anotacao>
        {dia(x.dia)} · {x.texto}<button type="button" aria-label={`Apagar anotação ${x.texto}`} onClick={async () => { await apagar('anotacoes', x.id).catch(() => undefined); await anot.recarregar() }} className="ml-0.5 text-[#c88] hover:text-[#a33] print:hidden">×</button></li>)}</ul> : null}
    </Card>
    <div className="grid gap-4 md:grid-cols-2">
      <Tabela titulo="Canais" nome="canais" linhas={canais.rows} colunas={[{ k: 'canal', rotulo: 'Canal' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'taxa_engajamento', rotulo: 'Engajamento', tipo: 'pct' }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda' }]} />
      <Tabela titulo="Páginas mais vistas" nome="paginas" linhas={paginas.rows} colunas={[{ k: 'pagina', rotulo: 'Página' }, { k: 'visualizacoes', rotulo: 'Visualizações', barra: true }, { k: 'tempo_engajado_s', rotulo: 'Tempo engajado', tipo: 'tempo' }]} />
    </div>
  </div>
}

function Aquisicao({ r }: { r: R }) {
  const canais = r<Linha>('canais'), origens = r<Linha>('origens'), campanhas = r<Linha>('campanhas')
  return <div className="grid gap-4">
    <Tabela titulo="Canais" nome="canais" linhas={canais.rows} colunas={[{ k: 'canal', rotulo: 'Canal' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'visitantes', rotulo: 'Visitantes' },
      { k: 'taxa_engajamento', rotulo: 'Engajamento', tipo: 'pct' }, { k: 'tempo_engajado_s', rotulo: 'Tempo engajado', tipo: 'tempo' }, { k: 'conversoes', rotulo: 'Conversões' }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda' }]} />
    <div className="grid gap-4 md:grid-cols-2">
      <Tabela titulo="Origens" nome="origens" linhas={origens.rows} colunas={[{ k: 'origem', rotulo: 'Origem' }, { k: 'canal', rotulo: 'Canal', tipo: 'texto' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda' }]} />
      <Tabela titulo="Campanhas" nome="campanhas" linhas={campanhas.rows} vazio="Nenhuma visita com utm_campaign no período." colunas={[{ k: 'campanha', rotulo: 'Campanha' }, { k: 'origem', rotulo: 'Origem', tipo: 'texto' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'conversoes', rotulo: 'Conversões' }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda' }]} />
    </div>
  </div>
}

function Comportamento({ r }: { r: R }) {
  const paginas = r<Linha>('paginas'), entradas = r<Linha>('entradas'), buscas = r<Linha>('buscas'), saidas = r<Linha>('saidas'), eventos = r<Linha>('eventos')
  return <div className="grid gap-4">
    <Tabela titulo="Páginas" nome="paginas" limite={15} linhas={paginas.rows} colunas={[{ k: 'pagina', rotulo: 'Página' }, { k: 'visualizacoes', rotulo: 'Visualizações', barra: true }, { k: 'visitantes', rotulo: 'Visitantes' },
      { k: 'tempo_engajado_s', rotulo: 'Tempo engajado', tipo: 'tempo' }, { k: 'taxa_saida', rotulo: 'Saída', tipo: 'pct' }]} />
    <div className="grid gap-4 md:grid-cols-2">
      <Tabela titulo="Páginas de entrada" nome="entradas" linhas={entradas.rows} colunas={[{ k: 'pagina', rotulo: 'Página' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'taxa_engajamento', rotulo: 'Engajamento', tipo: 'pct' }]} />
      <Tabela titulo="Buscas no site" nome="buscas" linhas={buscas.rows} vazio="Nenhuma busca (endereços com ?q=, ?s= ou ?busca=)." colunas={[{ k: 'termo', rotulo: 'Termo' }, { k: 'vezes', rotulo: 'Buscas', barra: true }, { k: 'pessoas', rotulo: 'Pessoas' }]} />
      <Tabela titulo="Links externos e downloads" nome="saidas" linhas={saidas.rows?.map(x => ({ ...x, nome: `${x.tipo === 'download' ? '⬇ ' : '↗ '}${x.nome}` })) ?? null} vazio="Nenhum clique para outro site ou arquivo." colunas={[{ k: 'nome', rotulo: 'Destino' }, { k: 'cliques', rotulo: 'Cliques', barra: true }, { k: 'pessoas', rotulo: 'Pessoas' }]} />
      <Tabela titulo="Eventos" nome="eventos" linhas={eventos.rows} colunas={[{ k: 'evento', rotulo: 'Evento' }, { k: 'total', rotulo: 'Total', barra: true }, { k: 'visitantes', rotulo: 'Pessoas' }]} />
    </div>
  </div>
}

function Publico({ r }: { r: R }) {
  const novos = r<Linha & { grupo: string; tipo: string; nome: string }>('novos'), cidades = r<Linha>('cidades'), ap = r<{ tipo: string; nome: string; visitantes: number }>('aparelhos')
  const tipo = (k: string) => ap.rows ? ap.rows.filter(x => x.tipo === k).map(x => ({ nome: x.nome, visitantes: x.visitantes })) : null
  return <div className="grid gap-4 md:grid-cols-2">
    <Tabela titulo="Novos e recorrentes" nome="novos-recorrentes" linhas={novos.rows?.filter(x => x.grupo === 'tipo') ?? null} colunas={[{ k: 'nome', rotulo: 'Visitantes' }, { k: 'sessoes', rotulo: 'Sessões', barra: true }, { k: 'visitantes', rotulo: 'Pessoas' }, { k: 'taxa_engajamento', rotulo: 'Engajamento', tipo: 'pct' }, { k: 'conversoes', rotulo: 'Conversões' }]} />
    <Tabela titulo="Frequência de visitas" nome="frequencia" linhas={novos.rows?.filter(x => x.grupo === 'frequencia') ?? null} colunas={[{ k: 'nome', rotulo: 'Sessões no período' }, { k: 'visitantes', rotulo: 'Pessoas', barra: true }]} />
    <Tabela titulo="Cidades" nome="cidades" linhas={cidades.rows} colunas={[{ k: 'cidade', rotulo: 'Cidade' }, { k: 'regiao', rotulo: 'Estado', tipo: 'texto' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }, { k: 'sessoes', rotulo: 'Sessões' }]} />
    <Tabela titulo="Países" nome="paises" linhas={tipo('pais')} colunas={[{ k: 'nome', rotulo: 'País' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }]} />
    <Tabela titulo="Aparelhos" nome="aparelhos" linhas={tipo('aparelho')} colunas={[{ k: 'nome', rotulo: 'Aparelho' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }]} />
    <Tabela titulo="Navegadores" nome="navegadores" linhas={tipo('navegador')} colunas={[{ k: 'nome', rotulo: 'Navegador' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }]} />
    <Tabela titulo="Sistemas" nome="sistemas" linhas={tipo('sistema')} colunas={[{ k: 'nome', rotulo: 'Sistema' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }]} />
    <Tabela titulo="Idiomas" nome="idiomas" linhas={tipo('idioma')} colunas={[{ k: 'nome', rotulo: 'Idioma' }, { k: 'visitantes', rotulo: 'Visitantes', barra: true }]} />
  </div>
}

function Loja({ r, site, days }: { r: R; site: string; days: number }) {
  const t = r<{ pedidos: number; receita: number; ticket_medio: number | null; compradores: number; taxa_conversao: number | null }>('loja'), produtos = r<Linha>('produtos'), canais = r<Linha>('canais')
  const funil = useConsulta(site === 'todos' ? null : site, noPeriodo({ tipo: 'funil', passos: ['ver_produto', 'adicionar_carrinho', 'iniciar_checkout', 'compra'].map(evento => ({ evento, filtros: [] })), janela_dias: 7, filtros: [], de: '', ate: '' }, days), 0)
  const l = t.rows?.[0]
  if (l && !l.pedidos && produtos.rows && !produtos.rows.length) return <Card>
    <p className="text-[15px] font-semibold text-[#111]">Nenhuma compra registrada ainda</p>
    <p className="mt-1 text-[13px] text-[#555]">Na página de obrigado, chame <code>otto.compra({'{ pedido: \'123\', valor: 199.9, itens: [{ id, nome, preco, quantidade }] }'})</code>. Para o funil, use também <code>otto.produto(item)</code>, <code>otto.carrinho(item)</code> e <code>otto.checkout(…)</code>.</p>
  </Card>
  return <div className="grid gap-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {([['Receita', l ? moeda(l.receita) : '—'], ['Pedidos', l ? num(l.pedidos) : '—'], ['Ticket médio', l ? moeda(l.ticket_medio) : '—'], ['Taxa de conversão', l?.taxa_conversao != null ? `${num(l.taxa_conversao)}%` : '—']] as [string, string][])
        .map(([k, v]) => <Card key={k} className="p-4"><p className="text-[12.5px] text-[#6b6b6b]">{k}</p><p className="mt-1 text-[24px] font-semibold tabular-nums text-[#111]" data-loja>{v}</p></Card>)}
    </div>
    {site !== 'todos' ? <Card title="Funil de compra">{funil.erro ? <p className="text-[13px] text-[#a33]">{funil.erro}</p> : funil.resultado?.tipo === 'funil' ? <>
      <GraficoFunil r={funil.resultado} />
      {!funil.resultado.passos[0].pessoas && l?.pedidos ? <p className="mt-3 text-[12.5px] text-[#888]">As compras chegam, mas os passos antes delas não: chame <code>otto.produto(item)</code> na página do produto, <code>otto.carrinho(item)</code> ao adicionar e <code>otto.checkout(…)</code> ao iniciar o pagamento.</p> : null}
    </> : <div className="h-40 animate-pulse rounded-xl bg-[#f5f5f5]" />}</Card> : null}
    <div className="grid gap-4 md:grid-cols-2">
      <Tabela titulo="Produtos" nome="produtos" linhas={produtos.rows} colunas={[{ k: 'produto', rotulo: 'Produto' }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda', barra: true }, { k: 'vendidos', rotulo: 'Vendidos' }, { k: 'carrinho', rotulo: 'No carrinho' }, { k: 'visualizacoes', rotulo: 'Viram' }]} />
      <Tabela titulo="Receita por canal" nome="receita-canal" linhas={canais.rows?.filter(c => Number(c.receita) > 0) ?? null} vazio="Sem receita no período." colunas={[{ k: 'canal', rotulo: 'Canal' }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda', barra: true }, { k: 'conversoes', rotulo: 'Sessões com compra' }]} />
    </div>
  </div>
}

function Atribuicao({ site, days, extra }: { site: string; days: number; extra: Record<string, string> }) {
  const [modelo, setModelo] = useState('ultimo')
  const [conversao, setConversao] = useState('compra')
  const eventos = useReport<{ evento: string }>('eventos', site, days, extra)
  const at = useReport<Linha>('atribuicao', site, days, { ...extra, modelo, conversao })
  const cam = useReport<Linha>('caminhos-canais', site, days, { ...extra, conversao })
  return <div className="grid gap-4">
    <Card className="flex flex-wrap items-center gap-2 print:hidden">
      <label className="flex items-center gap-2 text-[13px] text-[#333]">Conversão
        <select aria-label="Evento de conversão" value={conversao} onChange={e => setConversao(e.target.value)} className={campoCls}>
          {[...new Set(['compra', ...(eventos.rows?.map(e => e.evento).filter(e => !e.startsWith('$')) ?? [])])].map(e => <option key={e} value={e}>{e}</option>)}</select></label>
      <div role="group" aria-label="Modelo de atribuição" className="flex rounded-lg border border-[#e2e2e2] bg-white p-0.5">
        {([['ultimo', 'Último clique'], ['primeiro', 'Primeiro clique'], ['linear', 'Linear']] as const).map(([k, v]) => <button key={k} type="button" aria-pressed={modelo === k} onClick={() => setModelo(k)}
          className={`h-8 rounded-md px-3 text-[12.5px] ${modelo === k ? 'bg-[#111] text-white' : 'text-[#555] hover:bg-[#f3f3f3]'}`}>{v}</button>)}</div>
      <p className="w-full text-[12px] text-[#888]">{modelo === 'ultimo' ? 'O crédito vai para o último canal antes da conversão, ignorando visitas diretas (como no Google Analytics).' : modelo === 'primeiro' ? 'O crédito vai para o canal que trouxe a pessoa pela primeira vez.' : 'O crédito é dividido igualmente entre os canais das visitas.'} Olha as visitas dos 30 dias antes de cada conversão.</p>
    </Card>
    <div className="grid gap-4 md:grid-cols-2">
      <Tabela titulo="Conversões por canal" nome={`atribuicao-${modelo}`} linhas={at.rows} vazio={`Nenhum evento "${conversao}" no período.`} colunas={[{ k: 'canal', rotulo: 'Canal' }, { k: 'conversoes', rotulo: 'Conversões', barra: true }, { k: 'receita', rotulo: 'Receita', tipo: 'moeda' }]} />
      <Tabela titulo="Caminhos até a conversão" nome="caminhos-canais" linhas={cam.rows} vazio="Sem conversões no período." colunas={[{ k: 'caminho', rotulo: 'Caminho' }, { k: 'conversoes', rotulo: 'Conversões', barra: true }, { k: 'toques', rotulo: 'Visitas' }]} />
    </div>
  </div>
}
