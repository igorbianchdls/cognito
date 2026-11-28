'use client'

// Editor SQL: consultas livres sobre `eventos` (os eventos do site, com a coluna person) e `contas`. Só leitura, só os
// dados da empresa, 15 segundos e até 1000 linhas. Resultado em tabela, com CSV.
import { useState } from 'react'
import { api } from './api'
import { baixarCsv } from './exportar'
import { Card, primario, secundario, Tela } from './ui'

const EXEMPLOS: [string, string][] = [
  ['Eventos por dia', "SELECT date_trunc('day', \"timestamp\")::date AS dia, count(*) AS eventos, count(DISTINCT person) AS pessoas\nFROM eventos\nWHERE \"timestamp\" > now() - interval '30 days'\nGROUP BY 1 ORDER BY 1"],
  ['Páginas por canal de origem', "SELECT COALESCE(utm_source, referrer_host, '(direto)') AS origem, path, count(*) AS vistas\nFROM eventos WHERE event = '$pageview'\nGROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50"],
  ['Receita por plano (propriedade)', "SELECT properties ->> 'plano' AS plano, sum((properties ->> 'valor')::numeric) AS receita\nFROM eventos WHERE event = 'compra' AND properties ? 'valor'\nGROUP BY 1 ORDER BY 2 DESC"],
  ['Contas mais ativas', "SELECT c.nome, count(DISTINCT e.person) AS pessoas, count(*) AS eventos\nFROM eventos e JOIN contas c ON c.conta = e.group_id\nWHERE e.\"timestamp\" > now() - interval '30 days'\nGROUP BY 1 ORDER BY 3 DESC"],
]
type R = { colunas: string[]; linhas: Record<string, unknown>[]; total: number; cortado: boolean; ms: number }

export function SqlView() {
  return <Tela title="SQL" subtitle="Consultas livres sobre os eventos e as contas do site. Só leitura.">{site => <Editor key={site.id} site={site.id} />}</Tela>
}

function Editor({ site }: { site: string }) {
  const [sql, setSql] = useState(EXEMPLOS[0][1])
  const [r, setR] = useState<R | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [rodando, setRodando] = useState(false)
  const rodar = async () => { setRodando(true); setErro(null); try { setR(await api<R>('sql', { json: { propriedade: site, sql } })) } catch (e) { setErro((e as Error).message); setR(null) } finally { setRodando(false) } }
  return <div className="grid gap-4">
    <Card className="grid gap-2">
      <div className="flex flex-wrap gap-1.5">{EXEMPLOS.map(([nome, q]) => <button key={nome} type="button" onClick={() => setSql(q)} className="rounded-full border border-[#e2e2e2] px-2.5 py-1 text-[12px] text-[#555] hover:bg-[#f5f5f5]">{nome}</button>)}</div>
      <textarea aria-label="Consulta SQL" value={sql} onChange={e => setSql(e.target.value)} spellCheck={false} rows={8}
        onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void rodar() } }}
        className="w-full rounded-xl border border-[#e2e2e2] bg-[#0f1115] p-3 font-mono text-[13px] leading-relaxed text-[#e6e6e6] outline-none focus:border-[#2a78d6]" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void rodar()} disabled={rodando} className={primario}>{rodando ? 'Rodando…' : 'Rodar (Ctrl+Enter)'}</button>
        {r?.linhas.length ? <button type="button" className={secundario} onClick={() => baixarCsv('consulta', r.linhas)}>CSV</button> : null}
        <span className="text-[12px] text-[#888]">Tabelas: <code>eventos</code> (event, &quot;timestamp&quot;, person, distinct_id, user_id, group_id, session_id, path, url, title, utm_*, referrer_host, device, browser, os, country, region, city, properties) e <code>contas</code> (conta, nome, dados).</span>
      </div>
    </Card>
    {erro ? <div role="alert" className="rounded-2xl border border-[#f3d2d2] bg-[#fdf6f6] p-4 font-mono text-[12.5px] text-[#8a2b2b]">{erro}</div> : null}
    {r ? <Card className="min-w-0 p-0">
      <p className="border-b border-[#f2f2f2] px-4 py-2 text-[12px] text-[#888]" data-sql-status>{r.total} linha(s){r.cortado ? ' (mostrando 1000)' : ''} · {r.ms} ms</p>
      {!r.linhas.length ? <p className="p-4 text-[13px] text-[#888]">Nenhuma linha.</p> : <div className="max-h-[520px] overflow-auto"><table className="w-full text-[12.5px]" data-sql>
        <thead className="sticky top-0 bg-white"><tr>{r.colunas.map(c => <th key={c} className="border-b border-[#eee] px-3 py-2 text-left font-medium text-[#666]">{c}</th>)}</tr></thead>
        <tbody>{r.linhas.map((l, i) => <tr key={i} className="border-t border-[#f5f5f5]">{r.colunas.map(c => { const v = l[c]; return <td key={c} className="max-w-[320px] truncate px-3 py-1.5 font-mono text-[#222]" title={typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')}>
          {v == null ? <span className="text-[#bbb]">null</span> : typeof v === 'object' ? JSON.stringify(v) : String(v).replace(/^(\d{4}-\d{2}-\d{2})T00:00:00(\.000)?Z$/, '$1')}</td> })}</tr>)}</tbody>
      </table></div>}
    </Card> : null}
  </div>
}
