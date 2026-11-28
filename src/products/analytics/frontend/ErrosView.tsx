'use client'

// Erros do site: os erros de JavaScript que os visitantes tiveram (o otto.js captura sozinho), agrupados por mensagem
// e arquivo, com quantas pessoas, por dia, a pilha e o link para a gravação de uma sessão com o erro.
import Link from 'next/link'
import { useState } from 'react'
import { Bar, BarChart, ResponsiveContainer, Tooltip } from 'recharts'
import { useLeitura } from './api'
import { Card, campoCls, haQuanto, Notice, Tela, Vazio } from './ui'

type Erro = { id: string; mensagem: string; arquivo: string | null; tipo: string; vezes: number; pessoas: number; sessoes: number; primeira_vez: string; ultima_vez: string; pagina: string | null; navegador: string | null; pilha: string | null; sessoes_ids: string[] | null }

export function ErrosView() {
  return <Tela title="Erros" subtitle="O que quebrou no site, para quantas pessoas e onde.">{site => <Erros key={site.id} site={site.id} />}</Tela>
}

function Erros({ site }: { site: string }) {
  const [dias, setDias] = useState(7)
  const [aberto, setAberto] = useState<string | null>(null)
  const l = useLeitura<{ erros: Erro[]; por_dia: { id: string; dia: string; n: number }[] }>(`erros?propriedade=${site}&dias=${dias}`)
  return <div className="grid gap-3">
    <select aria-label="Período" value={dias} onChange={e => setDias(Number(e.target.value))} className={`${campoCls} w-40`}><option value={1}>Últimas 24 h</option><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option></select>
    {l.erro ? <Notice tone="error">{l.erro}</Notice> : !l.dados ? <div className="h-48 animate-pulse rounded-2xl bg-[#f0f0f0]" /> : !l.dados.erros.length ? <Vazio titulo="Nenhum erro no período 🎉">O otto.js manda os erros de JavaScript dos visitantes sozinho. Também dá para mandar à mão: <code>otto.track(&apos;$erro&apos;, {'{ mensagem }'})</code>.</Vazio>
      : <Card className="p-0"><ul className="divide-y divide-[#f2f2f2]">{l.dados.erros.map(e => {
        const serie = l.dados!.por_dia.filter(d => d.id === e.id)
        return <li key={e.id} data-erro>
          <button type="button" onClick={() => setAberto(aberto === e.id ? null : e.id)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-[#fafafa]" aria-expanded={aberto === e.id}>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#fdf0f0] text-[13px] font-bold text-[#c92a2a]" aria-hidden>!</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-mono text-[13px] font-medium text-[#111]">{e.mensagem}</span>
              <span className="block truncate text-[12px] text-[#888]">{e.arquivo ?? (e.tipo === 'promessa' ? 'promessa sem tratamento' : '—')} · {e.pagina} · {e.navegador}</span></span>
            <span className="hidden h-8 w-24 sm:block">{serie.length > 1 ? <ResponsiveContainer width="100%" height="100%"><BarChart data={serie}><Tooltip formatter={v => [v, 'Vezes']} labelFormatter={(_, p) => (p?.[0]?.payload as { dia: string } | undefined)?.dia ?? ''} contentStyle={{ fontSize: 11 }} /><Bar dataKey="n" fill="#e03131" /></BarChart></ResponsiveContainer> : null}</span>
            <span className="w-20 shrink-0 text-right text-[12.5px]"><b className="tabular-nums">{e.vezes}</b> vezes<br /><span className="text-[#888]">{e.pessoas} pessoa(s)</span></span>
            <span className="w-16 shrink-0 text-right text-[12px] text-[#999]">{haQuanto(e.ultima_vez)}</span>
          </button>
          {aberto === e.id ? <div className="grid gap-2 bg-[#fafafa] px-5 py-3 text-[12.5px]">
            {e.pilha ? <pre className="max-h-60 overflow-auto rounded-lg bg-[#111] p-3 text-[11.5px] text-[#eee]">{e.pilha}</pre> : <p className="text-[#888]">Sem pilha (o navegador não mandou).</p>}
            {e.sessoes_ids?.length ? <p>Gravações de sessões com o erro: {e.sessoes_ids.slice(0, 5).map(s => <Link key={s} href={`/analytics/gravacoes?sessao=${encodeURIComponent(s)}`} className="mr-2 font-medium text-[#2a78d6] hover:underline">▶ {s.slice(0, 8)}</Link>)}</p> : null}
          </div> : null}
        </li> })}</ul></Card>}
  </div>
}
