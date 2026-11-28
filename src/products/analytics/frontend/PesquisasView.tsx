'use client'

// Pesquisas no site: monta as perguntas (NPS, escala, escolha, texto), escolhe onde e para quem aparecem, liga e vê
// os resultados (NPS, médias, contagens e as respostas escritas). O otto.js mostra a pesquisa sozinho no site.
import { useEffect, useState } from 'react'
import { api, apagar, salvar, useLista } from './api'
import { Card, campoCls, Notice, perigo, primario, quando, secundario, Tela, Vazio } from './ui'

type Pergunta = { tipo: 'nps'; texto: string } | { tipo: 'escala'; texto: string; max: 5 | 10 } | { tipo: 'escolha'; texto: string; opcoes: string[]; varias?: boolean } | { tipo: 'texto'; texto: string }
type Alvo = { paginas: string[]; atraso_s: number; amostra: number; so_identificados: boolean }
type Pesquisa = { id: string; name: string; perguntas: Pergunta[]; alvo: Alvo; ativo: boolean; created_at: string }
type Resultado = { vistas: number; respostas: number; fechadas: number; taxa_resposta: number | null
  perguntas: (Pergunta & { total: number; nps?: number | null; media?: number | null; promotores?: number; neutros?: number; detratores?: number
    distribuicao?: { valor: number; n: number }[]; opcoes_contagem?: { opcao: string; n: number }[]; textos?: { texto: string; quando: string }[] })[] }
const TIPOS = { nps: 'NPS (0 a 10)', escala: 'Nota (1 a 5)', escolha: 'Múltipla escolha', texto: 'Resposta escrita' }
const nova = (): Omit<Pesquisa, 'id' | 'created_at'> => ({ name: 'Satisfação', ativo: false, alvo: { paginas: [], atraso_s: 5, amostra: 100, so_identificados: false },
  perguntas: [{ tipo: 'nps', texto: 'De 0 a 10, quanto você recomendaria a gente para um amigo?' }, { tipo: 'texto', texto: 'O que podemos melhorar?' }] })

export function PesquisasView() {
  return <Tela title="Pesquisas" subtitle="Pergunte direto no site: NPS, notas, escolhas e respostas escritas.">{site => <Pesquisas key={site.id} site={site.id} />}</Tela>
}

function Pesquisas({ site }: { site: string }) {
  const l = useLista<Pesquisa>('pesquisas', site)
  const [editando, setEditando] = useState<Pesquisa | 'nova' | null>(null)
  const [aberta, setAberta] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const alternar = async (p: Pesquisa) => { try { await salvar('pesquisas', { ativo: !p.ativo }, p.id); await l.recarregar() } catch (e) { setErro((e as Error).message) } }
  return <div className="grid gap-4">
    <div><button type="button" className={primario} onClick={() => setEditando('nova')}>Nova pesquisa</button></div>
    {erro || l.erro ? <Notice tone="error">{erro ?? l.erro}</Notice> : null}
    {editando ? <Editor site={site} inicial={editando === 'nova' ? undefined : editando} fechar={async () => { setEditando(null); await l.recarregar() }} /> : null}
    {!l.itens ? <div className="h-24 animate-pulse rounded-2xl bg-[#f0f0f0]" /> : !l.itens.length && !editando ? <Vazio titulo="Nenhuma pesquisa ainda">Ex.: NPS para quem já comprou, ou &quot;o que faltou?&quot; para quem sai da página de preços.</Vazio>
      : l.itens.map(p => <Card key={p.id} className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3" data-pesquisa>
          <button type="button" role="switch" aria-checked={p.ativo} aria-label={`Ligar ${p.name}`} onClick={() => void alternar(p)} className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${p.ativo ? 'bg-[#2f9e44]' : 'bg-[#d5d8dc]'}`}>
            <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform ${p.ativo ? 'translate-x-[18px]' : 'translate-x-0.5'}`} /></button>
          <span className="min-w-0 flex-1"><span className="block text-[14.5px] font-semibold text-[#111]">{p.name}</span>
            <span className="block text-[12px] text-[#888]">{p.perguntas.length} pergunta(s) · {p.alvo.paginas?.length ? `em ${p.alvo.paginas.join(', ')}` : 'todas as páginas'} · {p.alvo.amostra}% · depois de {p.alvo.atraso_s} s{p.alvo.so_identificados ? ' · só identificados' : ''}</span></span>
          <button type="button" className={secundario} onClick={() => setAberta(aberta === p.id ? null : p.id)}>{aberta === p.id ? 'Esconder resultados' : 'Resultados'}</button>
          <button type="button" className={secundario} onClick={() => setEditando(p)}>Editar</button>
        </div>
        {aberta === p.id ? <Resultados id={p.id} /> : null}
      </Card>)}
  </div>
}

function Editor({ site, inicial, fechar }: { site: string; inicial?: Pesquisa; fechar: () => void }) {
  const [p, setP] = useState(inicial ?? nova())
  const [paginas, setPaginas] = useState(p.alvo.paginas.join(', '))
  const [erro, setErro] = useState<string | null>(null)
  const muda = (i: number, q: Partial<Pergunta>) => setP({ ...p, perguntas: p.perguntas.map((x, k) => k === i ? { ...x, ...q } as Pergunta : x) })
  async function gravar() {
    try {
      const alvo = { ...p.alvo, paginas: paginas.split(',').map(x => x.trim()).filter(Boolean) }
      await salvar('pesquisas', { ...(inicial ? {} : { property_id: site }), name: p.name, perguntas: p.perguntas, alvo, ativo: p.ativo }, inicial?.id); fechar()
    } catch (e) { setErro((e as Error).message) }
  }
  return <Card className="grid gap-3">
    <input aria-label="Nome da pesquisa" value={p.name} onChange={e => setP({ ...p, name: e.target.value })} className="h-10 rounded-lg border border-[#e2e2e2] px-3 text-[15px] font-semibold" />
    {p.perguntas.map((q, i) => <div key={i} className="grid gap-1.5 rounded-xl border border-[#eee] p-2.5" data-pergunta>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="grid size-5 place-items-center rounded bg-[#eef4fc] text-[11px] font-semibold text-[#2a78d6]">{i + 1}</span>
        <select aria-label="Tipo de pergunta" value={q.tipo} onChange={e => { const t = e.target.value as Pergunta['tipo']; muda(i, t === 'escolha' ? { tipo: t, opcoes: ['Sim', 'Não'] } : t === 'escala' ? { tipo: t, max: 5 } : { tipo: t }) }} className={campoCls}>
          {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {p.perguntas.length > 1 ? <button type="button" aria-label="Tirar pergunta" onClick={() => setP({ ...p, perguntas: p.perguntas.filter((_, k) => k !== i) })} className="ml-auto grid size-7 place-items-center rounded-md text-[#999] hover:bg-[#f3f3f3]">×</button> : null}
      </div>
      <input aria-label="Pergunta" value={q.texto} maxLength={200} onChange={e => muda(i, { texto: e.target.value })} className={campoCls} />
      {q.tipo === 'escolha' ? <input aria-label="Opções" value={q.opcoes.join(', ')} onChange={e => muda(i, { opcoes: e.target.value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 8) } as Partial<Pergunta>)} placeholder="Opções separadas por vírgula" className={campoCls} /> : null}
    </div>)}
    {p.perguntas.length < 5 ? <button type="button" className={`${secundario} w-fit`} onClick={() => setP({ ...p, perguntas: [...p.perguntas, { tipo: 'texto', texto: 'Alguma sugestão?' }] })}>+ Pergunta</button> : null}
    <div className="grid gap-2 rounded-xl bg-[#fafafa] p-3 text-[13px] text-[#333] sm:grid-cols-2">
      <label className="grid gap-1">Em quais páginas (contém; vazio = todas)<input aria-label="Páginas da pesquisa" value={paginas} onChange={e => setPaginas(e.target.value)} placeholder="/precos, /obrigado" className={campoCls} /></label>
      <label className="grid gap-1">Aparece depois de (segundos)<input aria-label="Atraso" type="number" min={0} max={600} value={p.alvo.atraso_s} onChange={e => setP({ ...p, alvo: { ...p.alvo, atraso_s: Math.max(0, Number(e.target.value) || 0) } })} className={campoCls} /></label>
      <label className="grid gap-1">Para quantos % dos visitantes<input aria-label="Amostra" type="number" min={1} max={100} value={p.alvo.amostra} onChange={e => setP({ ...p, alvo: { ...p.alvo, amostra: Math.min(100, Math.max(1, Number(e.target.value) || 1)) } })} className={campoCls} /></label>
      <label className="flex items-center gap-2 self-end"><input type="checkbox" checked={p.alvo.so_identificados} onChange={e => setP({ ...p, alvo: { ...p.alvo, so_identificados: e.target.checked } })} />Só para quem se identificou</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={p.ativo} onChange={e => setP({ ...p, ativo: e.target.checked })} />Ligada (aparece no site)</label>
    </div>
    {erro ? <p role="alert" className="text-[13px] text-[#a33]">{erro}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="button" onClick={() => void gravar()} className={primario}>Salvar pesquisa</button><button type="button" onClick={fechar} className={secundario}>Cancelar</button>
      {inicial ? <button type="button" className={`${perigo} ml-auto`} onClick={async () => { if (!confirm(`Apagar "${inicial.name}"? As respostas continuam nos eventos.`)) return; await apagar('pesquisas', inicial.id).catch(() => undefined); fechar() }}>Apagar</button> : null}</div>
  </Card>
}

function Resultados({ id }: { id: string }) {
  const [r, setR] = useState<Resultado | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => { api<Resultado>(`pesquisas/${id}`).then(setR).catch(e => setErro((e as Error).message)) }, [id])
  if (erro) return <p className="text-[13px] text-[#a33]">{erro}</p>
  if (!r) return <div className="h-32 animate-pulse rounded-xl bg-[#f5f5f5]" />
  return <div className="grid gap-4 border-t border-[#f2f2f2] pt-3" data-resultados>
    <div className="flex flex-wrap gap-6 text-[13px] text-[#555]"><span><b className="text-[18px] text-[#111]">{r.vistas}</b> viram</span><span><b className="text-[18px] text-[#111]">{r.respostas}</b> responderam</span>
      <span><b className="text-[18px] text-[#111]">{r.taxa_resposta ?? 0}%</b> de resposta</span><span><b className="text-[18px] text-[#111]">{r.fechadas}</b> fecharam</span></div>
    {r.perguntas.map((q, i) => <div key={i} className="grid gap-2">
      <p className="text-[13.5px] font-medium text-[#111]">{i + 1}. {q.texto} <span className="font-normal text-[#999]">· {q.total} resposta(s)</span></p>
      {q.tipo === 'nps' ? <div className="flex flex-wrap items-center gap-4">
        <span className={`text-[34px] font-semibold tabular-nums ${q.nps == null ? 'text-[#999]' : q.nps >= 50 ? 'text-[#2f9e44]' : q.nps >= 0 ? 'text-[#f08c00]' : 'text-[#e03131]'}`} data-nps>{q.nps ?? '—'}</span>
        <div className="flex h-3 min-w-[200px] flex-1 overflow-hidden rounded-full bg-[#f1f3f5]">{[['promotores', '#2f9e44'], ['neutros', '#ced4da'], ['detratores', '#e03131']].map(([k, cor]) => {
          const n = Number(q[k as 'promotores'] ?? 0); return n ? <span key={k} title={`${k}: ${n}`} style={{ width: `${n / (q.total || 1) * 100}%`, background: cor }} /> : null })}</div>
        <span className="text-[12px] text-[#777]">{q.promotores} promotores · {q.neutros} neutros · {q.detratores} detratores</span></div>
        : q.tipo === 'escala' ? <p className="text-[13px]">Média <b className="text-[18px]">{q.media ?? '—'}</b></p>
          : q.tipo === 'escolha' ? <ul className="grid gap-1">{q.opcoes_contagem?.map(o => <li key={o.opcao} className="grid grid-cols-[minmax(0,160px)_1fr_40px] items-center gap-2 text-[13px]"><span className="truncate">{o.opcao}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-[#f1f3f5]"><span className="block h-full rounded-full bg-[#2a78d6]" style={{ width: `${o.n / (q.total || 1) * 100}%` }} /></span><span className="text-right tabular-nums">{o.n}</span></li>)}</ul>
            : <ul className="grid max-h-64 gap-1.5 overflow-auto">{q.textos?.length ? q.textos.map((t, k) => <li key={k} className="rounded-lg bg-[#fafafa] px-3 py-2 text-[13px]">{t.texto}<span className="ml-2 text-[11px] text-[#999]">{quando(t.quando)}</span></li>) : <li className="text-[13px] text-[#888]">Nenhuma resposta escrita ainda.</li>}</ul>}
    </div>)}
  </div>
}
