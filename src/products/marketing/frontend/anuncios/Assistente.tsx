'use client'
// Assistente de campanha: objetivo → público → orçamento e período → posicionamentos → criativo → prévia com o gasto
// máximo → confirmação. A campanha nasce pausada; ativar é um passo à parte, também com confirmação.
import { useEffect, useState } from 'react'
import { Card, Notice, campoCls, primario, secundario } from '@/products/analytics/frontend/ui'
import { chamar, useApi } from '@/products/automacoes/frontend/api'
import { Confirmar, OBJETIVOS, brl, type Estado } from './comum'
import { CriativoForm, useCriativos } from './Criativos'

type Local = { key: string; nome: string; tipo?: string }
type Interesse = { id: string; nome: string; tamanho?: number | null }
type Dados = { nome: string; objetivo: keyof typeof OBJETIVOS | ''; orcamento_diario: string; inicio: string; fim: string; criativo_id: string; formulario_id: string
  publico: { idade_min: number; idade_max: number; generos: 'todos' | 'mulheres' | 'homens'; cidades: Local[]; estados: Local[]; interesses: Interesse[]; publicos: string[]; excluir: string[] }
  posicionamentos: { automatico: boolean; facebook: string[]; instagram: string[] } }
type Previa = { nome: string; objetivo: string; orcamento_diario: number; inicio: string; fim: string | null; gasto_maximo: number; periodo: string; limite_diario: number; simulada: boolean
  conta: string; pagina: string; instagram: string | null; criativo: { nome: string; texto: string; titulo: string; link: string | null } | null; problemas: string[] }

const PASSOS = ['Objetivo', 'Público', 'Orçamento', 'Posicionamentos', 'Criativo', 'Revisar'] as const
const FB = { feed: 'Feed', story: 'Stories', facebook_reels: 'Reels', marketplace: 'Marketplace', video_feeds: 'Vídeos', right_hand_column: 'Coluna da direita', search: 'Resultados de busca' }
const IG = { stream: 'Feed', story: 'Stories', reels: 'Reels', explore: 'Explorar', explore_home: 'Início do Explorar', profile_feed: 'Feed do perfil' }
const campo = `${campoCls} mt-1 w-full`
const amanha = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)

export function Assistente({ estado, onFechar }: { estado: Estado; onFechar: () => void }) {
  const [passo, setPasso] = useState(0)
  const [d, setD] = useState<Dados>({ nome: '', objetivo: '', orcamento_diario: '30', inicio: amanha(), fim: '', criativo_id: '', formulario_id: '',
    publico: { idade_min: 18, idade_max: 65, generos: 'todos', cidades: [], estados: [], interesses: [], publicos: [], excluir: [] }, posicionamentos: { automatico: true, facebook: [], instagram: [] } })
  const [previa, setPrevia] = useState<{ previa: Previa; chave: string | null } | null>(null)
  const [confirmar, setConfirmar] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const corpo = () => ({ ...d, orcamento_diario: Number(d.orcamento_diario), fim: d.fim || null, formulario_id: d.formulario_id || null,
    publico: { ...d.publico, cidades: d.publico.cidades.map(x => ({ key: x.key, nome: x.nome })), estados: d.publico.estados.map(x => ({ key: x.key, nome: x.nome })), interesses: d.publico.interesses.map(x => ({ id: x.id, nome: x.nome })) } })
  async function verPrevia() {
    setOcupado(true)
    const r = await chamar<{ previa: Previa; chave: string | null }>('POST', '/api/marketing/anuncios/campanhas', corpo())
    setOcupado(false)
    if (!r.ok) return setMsg(r.erro)
    setPrevia(r.dados); setMsg(null); setPasso(5)
  }
  async function criar() {
    if (!previa?.chave) return
    setOcupado(true)
    const r = await chamar<{ id: string }>('POST', '/api/marketing/anuncios/campanhas', { ...corpo(), confirmar: true, chave: previa.chave })
    setOcupado(false); setConfirmar(false)
    if (!r.ok) return setMsg(r.erro)
    onFechar()
  }
  const pode = [!!d.objetivo && !!d.nome.trim(), true, Number(d.orcamento_diario) >= 6 && !!d.inicio, d.posicionamentos.automatico || d.posicionamentos.facebook.length + d.posicionamentos.instagram.length > 0,
    !!d.criativo_id && (d.objetivo !== 'leads' || !!d.formulario_id), !!previa?.chave]
  return (
    <div className="grid gap-4">
      <ol className="flex flex-wrap gap-1 text-[12.5px]" aria-label="Passos">
        {PASSOS.map((p, i) => (
          <li key={p}><button type="button" disabled={i > passo && !pode.slice(0, i).every(Boolean)} onClick={() => (i === 5 ? void verPrevia() : setPasso(i))} aria-current={i === passo ? 'step' : undefined}
            className={`rounded-full px-3 py-1 ${i === passo ? 'bg-[#111] text-white' : i < passo ? 'bg-[#e8f7ee] text-[#166534]' : 'bg-[#f3f3f5] text-[#777]'} disabled:opacity-50`}>{i + 1}. {p}</button></li>))}
      </ol>
      {msg ? <p role="alert" className="rounded-xl border border-[#f3d2d2] bg-[#fdf6f6] px-4 py-3 text-[13px] text-[#8a2b2b]">{msg}</p> : null}
      {passo === 0 ? <Objetivo d={d} setD={setD} /> : null}
      {passo === 1 ? <PassoPublico d={d} setD={setD} /> : null}
      {passo === 2 ? <Orcamento d={d} setD={setD} limite={estado.limite_diario ?? null} /> : null}
      {passo === 3 ? <PassoPosicionamentos d={d} setD={setD} temInstagram={!!estado.conexao?.instagram} /> : null}
      {passo === 4 ? <PassoCriativo d={d} setD={setD} /> : null}
      {passo === 5 && previa ? <Revisao p={previa.previa} /> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => (passo ? setPasso(passo - 1) : onFechar())} className={secundario}>{passo ? 'Voltar' : 'Cancelar'}</button>
        {passo < 4 ? <button type="button" disabled={!pode[passo]} onClick={() => setPasso(passo + 1)} className={primario}>Continuar</button> : null}
        {passo === 4 ? <button type="button" disabled={!pode[4] || ocupado} onClick={() => void verPrevia()} className={primario}>{ocupado ? 'Conferindo…' : 'Ver prévia'}</button> : null}
        {passo === 5 ? <button type="button" disabled={!previa?.chave || ocupado} onClick={() => setConfirmar(true)} className={primario}>Criar campanha (pausada)</button> : null}
      </div>
      {confirmar && previa ? <Confirmar titulo="Criar a campanha?" botao="Criar pausada" ocupado={ocupado} onCancelar={() => setConfirmar(false)} onConfirmar={() => void criar()}
        linhas={[['Campanha', previa.previa.nome], ['Orçamento', `${brl(previa.previa.orcamento_diario)}/dia`], ['Gasto máximo', `${brl(previa.previa.gasto_maximo)} (${previa.previa.periodo})`], ['Conta', previa.previa.conta]]}
        aviso={<>A campanha é criada <b>pausada</b>{previa.previa.simulada ? ' (simulada, nada vai para a Meta)' : ' na Meta'}. Ela só começa a rodar quando você ativar, com outra confirmação.</>} /> : null}
    </div>
  )
}

type Passo = { d: Dados; setD: (d: Dados) => void }

function Objetivo({ d, setD }: Passo) {
  return (
    <Card title="Qual é o objetivo?">
      <label className="mb-3 block max-w-lg text-[13px] text-[#555]">Nome da campanha<input value={d.nome} maxLength={200} onChange={e => setD({ ...d, nome: e.target.value })} className={campo} placeholder="Ex.: Black Friday — leads" /></label>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Objetivo">
        {(Object.keys(OBJETIVOS) as (keyof typeof OBJETIVOS)[]).map(k => (
          <button key={k} type="button" role="radio" aria-checked={d.objetivo === k} onClick={() => setD({ ...d, objetivo: k })}
            className={`rounded-xl border p-3 text-left text-[13px] ${d.objetivo === k ? 'border-[#111] ring-2 ring-[#111]/10' : 'border-[#ececef] hover:border-[#c7c7cc]'}`}>
            <b className="block text-[#111]">{OBJETIVOS[k].nome}</b><span className="text-[#666]">{OBJETIVOS[k].desc}</span></button>))}
      </div>
    </Card>
  )
}

function Busca<T extends { nome: string }>({ tipo, rotulo, onEscolher }: { tipo: 'locais' | 'interesses'; rotulo: string; onEscolher: (x: T) => void }) {
  const [q, setQ] = useState('')
  const [itens, setItens] = useState<T[]>([])
  useEffect(() => {
    if (q.trim().length < 2) return
    let vivo = true
    const t = setTimeout(() => { void chamar<{ itens: T[] }>('GET', `/api/marketing/anuncios/buscar?tipo=${tipo}&q=${encodeURIComponent(q)}`).then(r => { if (vivo && r.ok) setItens(r.dados.itens) }) }, 300)
    return () => { vivo = false; clearTimeout(t) }
  }, [q, tipo])
  return (
    <div className="relative">
      <input value={q} onChange={e => setQ(e.target.value)} className={campo} placeholder={rotulo} aria-label={rotulo} />
      {q.trim().length >= 2 && itens.length ? <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-[#e5e5ea] bg-white p-1 shadow-lg">
        {itens.map((x, i) => <li key={i}><button type="button" onClick={() => { onEscolher(x); setQ(''); setItens([]) }} className="w-full rounded px-2 py-1.5 text-left text-[13px] hover:bg-[#f2f2f4]">{x.nome}</button></li>)}
      </ul> : null}
    </div>
  )
}
const Chip = ({ t, onTirar }: { t: string; onTirar: () => void }) => <span className="inline-flex items-center gap-1 rounded-full bg-[#f3f3f5] px-2 py-0.5 text-[12px]">{t}<button type="button" onClick={onTirar} aria-label={`Tirar ${t}`} className="text-[#a33]">✕</button></span>

function PassoPublico({ d, setD }: Passo) {
  const { dados: pub } = useApi<{ publicos: { id: string; nome: string; tipo: string; status: string; meta_id: string | null }[] }>('/api/marketing/anuncios/publicos')
  const p = d.publico, set = (x: Partial<Dados['publico']>) => setD({ ...d, publico: { ...p, ...x } })
  const prontos = (pub?.publicos ?? []).filter(x => x.meta_id)
  return (
    <Card title="Para quem?">
      <div className="grid max-w-3xl gap-3 text-[13px] text-[#555]">
        <div className="grid grid-cols-3 gap-2">
          <label>Idade mínima<input type="number" min={18} max={65} value={p.idade_min} onChange={e => set({ idade_min: Number(e.target.value) })} className={campo} /></label>
          <label>Idade máxima<input type="number" min={18} max={65} value={p.idade_max} onChange={e => set({ idade_max: Number(e.target.value) })} className={campo} /></label>
          <label>Gênero<select value={p.generos} onChange={e => set({ generos: e.target.value as 'todos' })} className={campo}><option value="todos">Todos</option><option value="mulheres">Mulheres</option><option value="homens">Homens</option></select></label>
        </div>
        <div>Onde (vazio = Brasil todo)
          <Busca<Local> tipo="locais" rotulo="Buscar cidade ou estado" onEscolher={x => (x.tipo === 'estado' ? set({ estados: [...p.estados.filter(y => y.key !== x.key), x] }) : set({ cidades: [...p.cidades.filter(y => y.key !== x.key), x] }))} />
          <div className="mt-1.5 flex flex-wrap gap-1">{[...p.cidades, ...p.estados].map(x => <Chip key={x.key} t={x.nome} onTirar={() => set({ cidades: p.cidades.filter(y => y.key !== x.key), estados: p.estados.filter(y => y.key !== x.key) })} />)}</div>
        </div>
        <div>Interesses (opcional)
          <Busca<Interesse> tipo="interesses" rotulo="Buscar interesse (ex.: moda, fitness)" onEscolher={x => set({ interesses: [...p.interesses.filter(y => y.id !== x.id), x] })} />
          <div className="mt-1.5 flex flex-wrap gap-1">{p.interesses.map(x => <Chip key={x.id} t={x.nome} onTirar={() => set({ interesses: p.interesses.filter(y => y.id !== x.id) })} />)}</div>
        </div>
        {prontos.length ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <fieldset className="rounded-lg border border-[#ececef] p-2"><legend className="px-1">Mostrar para (públicos de anúncio)</legend>
              {prontos.map(x => <label key={x.id} className="flex items-center gap-2"><input type="checkbox" checked={p.publicos.includes(x.id)} onChange={e => set({ publicos: e.target.checked ? [...p.publicos, x.id] : p.publicos.filter(y => y !== x.id), excluir: p.excluir.filter(y => y !== x.id) })} />{x.nome}</label>)}</fieldset>
            <fieldset className="rounded-lg border border-[#ececef] p-2"><legend className="px-1">Não mostrar para</legend>
              {prontos.map(x => <label key={x.id} className="flex items-center gap-2"><input type="checkbox" checked={p.excluir.includes(x.id)} onChange={e => set({ excluir: e.target.checked ? [...p.excluir, x.id] : p.excluir.filter(y => y !== x.id), publicos: p.publicos.filter(y => y !== x.id) })} />{x.nome}</label>)}</fieldset>
          </div>) : <p className="text-[12px] text-[#888]">Dica: crie públicos de anúncio a partir dos públicos do CRM (clientes, leads) em Anúncios → Públicos de anúncio, para mostrar ou esconder os anúncios deles.</p>}
      </div>
    </Card>
  )
}

function Orcamento({ d, setD, limite }: Passo & { limite: number | null }) {
  const v = Number(d.orcamento_diario) || 0
  const dias = d.fim ? Math.round((Date.parse(d.fim) - Date.parse(d.inicio)) / 86400000) + 1 : null
  return (
    <Card title="Quanto e quando?">
      <div className="grid max-w-xl gap-3 text-[13px] text-[#555]">
        <label>Orçamento por dia (R$)<input type="number" min={6} step="1" value={d.orcamento_diario} onChange={e => setD({ ...d, orcamento_diario: e.target.value })} className={campo} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label>Começa em<input type="date" min={new Date().toISOString().slice(0, 10)} value={d.inicio} onChange={e => setD({ ...d, inicio: e.target.value })} className={campo} /></label>
          <label>Termina em (opcional)<input type="date" min={d.inicio} value={d.fim} onChange={e => setD({ ...d, fim: e.target.value })} className={campo} /></label>
        </div>
        <p className="rounded-lg bg-[#fafafa] p-3 text-[#111]">Gasto máximo: <b>{brl(dias ? v * dias : v * 30)}</b> {dias ? `em ${dias} dia(s)` : 'por mês (sem data de fim)'}.
          {limite != null ? <> Limite da empresa: {brl(limite)}/dia{v > limite ? <b className="text-[#a12b2b]"> — passa do limite</b> : null}.</> : null}</p>
        {v && v < 6 ? <p className="text-[#a12b2b]">A Meta exige pelo menos R$ 6 por dia.</p> : null}
      </div>
    </Card>
  )
}

function PassoPosicionamentos({ d, setD, temInstagram }: Passo & { temInstagram: boolean }) {
  const po = d.posicionamentos, set = (x: Partial<Dados['posicionamentos']>) => setD({ ...d, posicionamentos: { ...po, ...x } })
  const marca = (lista: string[], k: string, on: boolean) => (on ? [...lista, k] : lista.filter(y => y !== k))
  return (
    <Card title="Onde aparece?">
      <div className="grid max-w-3xl gap-3 text-[13px] text-[#555]">
        <label className="flex items-center gap-2"><input type="radio" checked={po.automatico} onChange={() => set({ automatico: true })} />Automático (recomendado): a Meta distribui onde rende mais.</label>
        <label className="flex items-center gap-2"><input type="radio" checked={!po.automatico} onChange={() => set({ automatico: false })} />Escolher os lugares</label>
        {!po.automatico ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <fieldset className="rounded-lg border border-[#ececef] p-2"><legend className="px-1">Facebook</legend>
              {Object.entries(FB).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={po.facebook.includes(k)} onChange={e => set({ facebook: marca(po.facebook, k, e.target.checked) })} />{l}</label>)}</fieldset>
            <fieldset disabled={!temInstagram} className="rounded-lg border border-[#ececef] p-2 disabled:opacity-50"><legend className="px-1">Instagram{temInstagram ? '' : ' (página sem Instagram)'}</legend>
              {Object.entries(IG).map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={po.instagram.includes(k)} onChange={e => set({ instagram: marca(po.instagram, k, e.target.checked) })} />{l}</label>)}</fieldset>
          </div>) : null}
        <p className="text-[12px] text-[#888]">Stories e Reels pedem vídeo ou imagem vertical (9:16); o Feed fica melhor em 1:1 ou 4:5. Exporte os formatos em Criativos.</p>
      </div>
    </Card>
  )
}

function PassoCriativo({ d, setD }: Passo) {
  const { dados, erro, recarregar } = useCriativos()
  const { dados: forms } = useApi<{ formularios: { meta_id: string; nome: string; ativo: boolean }[] }>(d.objetivo === 'leads' ? '/api/marketing/anuncios/formularios' : null)
  const [novo, setNovo] = useState(false)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  if (novo) return <CriativoForm inicial={{ cta: 'LEARN_MORE' }} ctas={dados.ctas} onFechar={(_m, id) => { setNovo(false); recarregar(); if (id) setD({ ...d, criativo_id: id }) }} />
  return (
    <Card title="O anúncio">
      <div className="grid gap-3 text-[13px] text-[#555]">
        {d.objetivo === 'leads' ? (
          <label className="max-w-lg">Formulário de lead<select value={d.formulario_id} onChange={e => setD({ ...d, formulario_id: e.target.value })} className={campo}>
            <option value="">Escolha…</option>{(forms?.formularios ?? []).filter(f => f.ativo).map(f => <option key={f.meta_id} value={f.meta_id}>{f.nome}</option>)}</select>
            {forms && !forms.formularios.length ? <span className="mt-1 block text-[12px] text-[#888]">Ligue um formulário em Anúncios → Formulários de lead.</span> : null}</label>) : null}
        <div className="flex items-center justify-between"><span>Escolha o criativo</span><button type="button" onClick={() => setNovo(true)} className={secundario}>Novo criativo</button></div>
        {!dados.criativos.length ? <p className="rounded-lg bg-[#fafafa] p-3">Nenhum criativo ainda. Crie um com uma imagem ou vídeo do Drive, do Editor ou de Vídeos.</p> : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Criativo">
            {dados.criativos.map(c => (
              <button key={c.id} type="button" role="radio" aria-checked={d.criativo_id === c.id} onClick={() => setD({ ...d, criativo_id: c.id })}
                className={`overflow-hidden rounded-xl border text-left ${d.criativo_id === c.id ? 'border-[#111] ring-2 ring-[#111]/10' : 'border-[#ececef]'}`}>
                {c.previa ? (c.tipo === 'video' ? <video src={c.previa} muted className="aspect-square w-full bg-[#f4f4f5] object-cover" /> : <img src={c.previa} alt="" className="aspect-square w-full bg-[#f4f4f5] object-cover" />) /* eslint-disable-line @next/next/no-img-element */
                  : <div className="grid aspect-square place-items-center bg-[#f4f4f5] text-[12px] text-[#999]">{c.tipo}</div>}
                <span className="block p-2"><b className="block truncate text-[#111]">{c.nome}</b><span className="line-clamp-2 text-[12px]">{c.texto}</span></span>
              </button>))}
          </div>)}
      </div>
    </Card>
  )
}

function Revisao({ p }: { p: Previa }) {
  const linhas: [string, string][] = [['Campanha', p.nome], ['Objetivo', OBJETIVOS[p.objetivo as keyof typeof OBJETIVOS]?.nome ?? p.objetivo], ['Conta e página', `${p.conta} · ${p.pagina}${p.instagram ? ` · @${p.instagram}` : ''}`],
    ['Período', `${p.inicio.split('-').reverse().join('/')}${p.fim ? ` a ${p.fim.split('-').reverse().join('/')}` : ' (sem fim)'}`], ['Orçamento', `${brl(p.orcamento_diario)} por dia`],
    ['Gasto máximo', `${brl(p.gasto_maximo)} (${p.periodo})`], ['Limite da empresa', `${brl(p.limite_diario)} por dia`], ['Criativo', p.criativo?.nome ?? '—']]
  return (
    <Card title="Revise antes de criar">
      {p.problemas.length ? <div role="alert" className="mb-3 rounded-lg border border-[#f3d2d2] bg-[#fdf6f6] p-3 text-[13px] text-[#8a2b2b]"><b>Antes de criar:</b><ul className="mt-1 list-disc pl-5">{p.problemas.map(x => <li key={x}>{x}</li>)}</ul></div> : null}
      <dl className="grid max-w-2xl gap-1.5 text-[13px]">{linhas.map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b border-[#f2f2f4] pb-1.5"><dt className="text-[#777]">{k}</dt><dd className="text-right font-medium text-[#111]">{v}</dd></div>)}</dl>
      {p.criativo ? <div className="mt-3 max-w-md rounded-xl border border-[#ececef] p-3 text-[13px]"><p className="whitespace-pre-wrap">{p.criativo.texto}</p><p className="mt-2 font-semibold">{p.criativo.titulo}</p>{p.criativo.link ? <p className="truncate text-[12px] text-[#2563eb]">{p.criativo.link}</p> : null}</div> : null}
      <p className="mt-3 text-[12.5px] text-[#666]">Nasce <b>pausada</b>{p.simulada ? ' e simulada (nada vai para a Meta)' : ''}. Depois de criada, ative em Campanhas.</p>
    </Card>
  )
}
