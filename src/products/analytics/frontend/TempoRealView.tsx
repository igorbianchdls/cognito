'use client'

// Tempo real: quem está no site agora e os últimos 30 minutos (por minuto, páginas, canais, eventos e lugares).
// Atualiza a cada 10 segundos.
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { useReport } from './reports'
import { Card, Notice, Tela } from './ui'

type TR = { agora: number; minutos: { minuto: number; pessoas: number; eventos: number }[]; paginas: { pagina: string; pessoas: number }[]; canais: { canal: string; pessoas: number }[]
  eventos: { evento: string; total: number }[]; lugares: { lugar: string; pais: string | null; pessoas: number }[] }

function Lista({ titulo, linhas, k, v }: { titulo: string; linhas: Record<string, unknown>[]; k: string; v: string }) {
  const max = Math.max(...linhas.map(l => Number(l[v]) || 0), 1)
  return <Card title={titulo}>{!linhas.length ? <p className="text-[13px] text-[#888]">Nada nos últimos 30 minutos.</p> : <ul className="grid gap-1.5">{linhas.map((l, i) => <li key={i} className="relative flex items-center justify-between gap-2 px-1 py-1 text-[13px]">
    <span aria-hidden className="absolute inset-y-0 left-0 rounded bg-[#2f9e44]/10" style={{ width: `${Number(l[v]) / max * 100}%` }} />
    <span className="relative truncate">{String(l[k] ?? '—')}</span><b className="relative tabular-nums">{Number(l[v]).toLocaleString('pt-BR')}</b></li>)}</ul>}</Card>
}

export function TempoRealView() {
  return <Tela title="Tempo real" subtitle="Agora e nos últimos 30 minutos. Atualiza sozinho.">{site => <Painel key={site.id} site={site.id} />}</Tela>
}

function Painel({ site }: { site: string }) {
  const r = useReport<TR>('tempo-real', site, 1, {}, 10000)
  if (r.error) return <Notice tone="error">{r.error}</Notice>
  const d = r.rows?.[0]
  if (!d) return <div className="h-64 animate-pulse rounded-2xl bg-[#f0f0f0]" />
  const minutos = Array.from({ length: 30 }, (_, i) => ({ minuto: i, rotulo: i === 29 ? 'agora' : `-${29 - i} min`, pessoas: d.minutos.find(m => m.minuto === i)?.pessoas ?? 0 }))
  return <div className="grid gap-4">
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="text-[13px] text-[#6b6b6b]">Pessoas no site agora (últimos 5 min)</p><p className="text-[44px] font-semibold tabular-nums tracking-[-0.02em] text-[#111]" data-tempo-real>{d.agora.toLocaleString('pt-BR')}</p></div>
        <div className="h-28 min-w-[260px] flex-1" role="img" aria-label="Pessoas por minuto nos últimos 30 minutos">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={minutos} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
            <XAxis dataKey="rotulo" tick={{ fontSize: 10, fill: '#999' }} axisLine={false} tickLine={false} interval={9} />
            <Tooltip cursor={{ fill: '#f3f3f3' }} formatter={v => [Number(v).toLocaleString('pt-BR'), 'Pessoas']} contentStyle={{ borderRadius: 10, border: '1px solid #ececec', fontSize: 12 }} />
            <Bar dataKey="pessoas" fill="#2f9e44" radius={[3, 3, 0, 0]} />
          </BarChart></ResponsiveContainer>
        </div>
      </div>
    </Card>
    <div className="grid gap-4 md:grid-cols-2">
      <Lista titulo="Páginas" linhas={d.paginas} k="pagina" v="pessoas" />
      <Lista titulo="Canais" linhas={d.canais} k="canal" v="pessoas" />
      <Lista titulo="Lugares" linhas={d.lugares} k="lugar" v="pessoas" />
      <Lista titulo="Eventos" linhas={d.eventos} k="evento" v="total" />
    </div>
  </div>
}
