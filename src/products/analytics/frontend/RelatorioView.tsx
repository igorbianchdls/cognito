'use client'

// Relatório da semana: os últimos 7 dias contra os 7 anteriores em uma página para imprimir ou salvar em PDF
// (totais, canais, páginas, cidades, loja e os alertas que dispararam).
import { useLista } from './api'
import { duracao } from './graficos'
import type { Property } from './properties'
import { useReport } from './reports'
import { Tela } from './ui'

type T = { visitantes: number; sessoes: number; paginas: number; taxa_engajamento: number | null; tempo_engajado_s: number | null; sessoes_novas: number; compras: number; receita: number }
const num = (n: unknown) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const moeda = (n: unknown) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const varia = (a?: number | null, b?: number | null) => a == null || !b ? '' : `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round((a - b) / b * 1000) / 10).toLocaleString('pt-BR')}%`

export function RelatorioView() {
  return <Tela title="Relatório da semana" subtitle="Os últimos 7 dias contra os 7 anteriores. Imprima ou salve em PDF."
    actions={() => <button type="button" onClick={() => window.print()} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white print:hidden">Imprimir / PDF</button>}>
    {site => <Relatorio key={site.id} site={site} />}
  </Tela>
}

function Bloco({ titulo, linhas, k, v, fmt = num }: { titulo: string; linhas: Record<string, unknown>[] | null; k: string; v: string; fmt?: (n: unknown) => string }) {
  return <section className="break-inside-avoid"><h2 className="mb-1.5 text-[13px] font-semibold uppercase tracking-wide text-[#666]">{titulo}</h2>
    {!linhas?.length ? <p className="text-[13px] text-[#888]">Sem dados.</p> : <table className="w-full text-[13px]"><tbody>{linhas.slice(0, 8).map((l, i) => <tr key={i} className="border-t border-[#eee]">
      <td className="py-1.5 pr-3">{String(l[k] ?? '—')}</td><td className="py-1.5 text-right tabular-nums">{fmt(l[v])}</td></tr>)}</tbody></table>}</section>
}

function Relatorio({ site }: { site: Property }) {
  const t = useReport<T>('totais', site.id, 7), a = useReport<T>('totais', site.id, 7, { anterior: '1' })
  const canais = useReport<Record<string, unknown>>('canais', site.id, 7), paginas = useReport<Record<string, unknown>>('paginas', site.id, 7)
  const cidades = useReport<Record<string, unknown>>('cidades', site.id, 7), produtos = useReport<Record<string, unknown>>('produtos', site.id, 7)
  const disparos = useLista<{ id: string; dia: string; texto: string }>('disparos', site.id)
  const x = t.rows?.[0], y = a.rows?.[0]
  const fim = new Date(), ini = new Date(fim.getTime() - 6 * 86400000)
  const linhas: [string, string, string][] = x ? [
    ['Visitantes', num(x.visitantes), varia(x.visitantes, y?.visitantes)], ['Sessões', num(x.sessoes), varia(x.sessoes, y?.sessoes)],
    ['Páginas vistas', num(x.paginas), varia(x.paginas, y?.paginas)], ['Taxa de engajamento', x.taxa_engajamento != null ? `${num(x.taxa_engajamento)}%` : '—', varia(x.taxa_engajamento, y?.taxa_engajamento)],
    ['Tempo engajado por sessão', duracao(x.tempo_engajado_s), varia(x.tempo_engajado_s, y?.tempo_engajado_s)], ['Sessões de quem veio pela 1ª vez', num(x.sessoes_novas), varia(x.sessoes_novas, y?.sessoes_novas)],
    ['Compras', num(x.compras), varia(x.compras, y?.compras)], ['Receita', moeda(x.receita), varia(x.receita, y?.receita)],
  ] : []
  return <article className="mx-auto grid max-w-3xl gap-6 rounded-2xl border border-[#ececec] bg-white p-8 print:border-0 print:p-0" data-relatorio>
    <style>{'@media print { aside, nav, header[class*="sticky"], [data-sidebar] { display: none !important } body { background: #fff !important } }'}</style>
    <header><p className="text-[12px] uppercase tracking-wide text-[#888]">Otto Analytics · {site.name}</p>
      <h2 className="text-[22px] font-semibold text-[#111]">{ini.toLocaleDateString('pt-BR')} a {fim.toLocaleDateString('pt-BR')}</h2></header>
    {!x ? <div className="h-40 animate-pulse rounded-xl bg-[#f5f5f5]" /> : <section className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4">{linhas.map(([k, v, d]) => <div key={k}>
      <p className="text-[12px] text-[#777]">{k}</p><p className="text-[20px] font-semibold tabular-nums text-[#111]">{v}</p><p className={`text-[11.5px] ${d.startsWith('▲') ? 'text-[#2f9e44]' : 'text-[#e03131]'}`}>{d}</p></div>)}</section>}
    <div className="grid gap-6 sm:grid-cols-2">
      <Bloco titulo="Canais" linhas={canais.rows} k="canal" v="sessoes" />
      <Bloco titulo="Páginas" linhas={paginas.rows} k="pagina" v="visualizacoes" />
      <Bloco titulo="Cidades" linhas={cidades.rows} k="cidade" v="visitantes" />
      <Bloco titulo="Produtos" linhas={produtos.rows} k="produto" v="receita" fmt={moeda} />
    </div>
    <Bloco titulo="Alertas da semana" linhas={disparos.itens?.filter(d => new Date(d.dia) >= new Date(ini.toISOString().slice(0, 10))) ?? null} k="dia" v="texto" fmt={v => String(v)} />
  </article>
}
