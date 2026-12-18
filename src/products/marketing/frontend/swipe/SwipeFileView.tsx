'use client'

// Swipe File (Marketing › Swipe): anúncios guardados pela equipe, em pastas. Grade com a prévia, abas Todos / Meus / Da
// equipe, filtros e o detalhe de cada anúncio. "Salvar anúncio" envia vídeos ou imagens direto ao armazenamento (link
// assinado) e grava marca, texto, chamada, links, datas, pastas, anotação e etiquetas.
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { Folder, FolderPlus, Images, Loader2, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import x from './swipe.module.css'

type Midia = { id: string; ordem: number; tipo: 'video' | 'imagem'; mime: string; url: string | null }
type Anuncio = {
  id: string; origem: string; plataforma: string; marca: string; titulo: string; texto: string; cta: string
  link_destino: string | null; link_origem: string | null; formato: string; iniciado_em: string | null; encerrado_em: string | null
  anotacao: string; etiquetas: string[]; criado_por: string; criado_em: string; pastas: string[]; midias: Midia[]; qtd_midias?: number
}
type Pasta = { id: string; nome: string; total: number }
type Lista = { anuncios: Anuncio[]; total: number; pagina: number; por_pagina: number; pastas: Pasta[]; marcas: string[]; pode_editar: boolean }

const PLATAFORMAS: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', linkedin: 'LinkedIn', google: 'Google', outra: 'Outra' }
const FORMATOS: Record<string, string> = { video: 'Vídeo', imagem: 'Imagem', carrossel: 'Carrossel' }
const input = 'h-9 w-full rounded-md border border-[#e4e4e7] bg-white px-3 text-sm outline-none focus:border-[#1c1915]'
const dataBr = (iso: string | null) => iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('pt-BR') : ''

async function api<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(url, { method: init?.method ?? 'GET', cache: 'no-store', headers: init?.body ? { 'content-type': 'application/json' } : undefined, body: init?.body ? JSON.stringify(init.body) : undefined })
  const json = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(json?.erro || 'Não foi possível concluir.')
  return json as T
}

function Campo({ rotulo, children, largo }: { rotulo: string; children: ReactNode; largo?: boolean }) {
  return <label className={`grid gap-1 text-sm ${largo ? 'sm:col-span-2' : ''}`}><span className="font-medium text-[#1c1915]">{rotulo}</span>{children}</label>
}

/** Prévia do anúncio na grade e no detalhe: vídeo (toca ao passar o mouse na grade) ou imagem. */
function Previa({ midia, grande }: { midia?: Midia; grande?: boolean }) {
  if (!midia?.url) return <div className="grid aspect-[4/5] place-items-center bg-[#f4f4f5] text-xs text-[#8e867b]">Sem prévia</div>
  if (midia.tipo === 'video') {
    return <video src={midia.url} className={`w-full bg-black ${grande ? 'max-h-[70vh]' : 'aspect-[4/5] object-cover'}`} muted={!grande} controls={grande} playsInline preload="metadata"
      onMouseEnter={e => { if (!grande) void e.currentTarget.play().catch(() => {}) }} onMouseLeave={e => { if (!grande) { e.currentTarget.pause(); e.currentTarget.currentTime = 0 } }} />
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={midia.url} alt="" className={`w-full bg-[#f4f4f5] ${grande ? 'max-h-[70vh] object-contain' : 'aspect-[4/5] object-cover'}`} />
}

type Formulario = { plataforma: string; marca: string; titulo: string; texto: string; cta: string; link_destino: string; link_origem: string; iniciado_em: string; encerrado_em: string; anotacao: string; etiquetas: string; pastas: string[] }
const vazio: Formulario = { plataforma: 'facebook', marca: '', titulo: '', texto: '', cta: '', link_destino: '', link_origem: '', iniciado_em: '', encerrado_em: '', anotacao: '', etiquetas: '', pastas: [] }
const doAnuncio = (a: Anuncio): Formulario => ({ plataforma: a.plataforma, marca: a.marca, titulo: a.titulo, texto: a.texto, cta: a.cta, link_destino: a.link_destino ?? '', link_origem: a.link_origem ?? '',
  iniciado_em: a.iniciado_em ?? '', encerrado_em: a.encerrado_em ?? '', anotacao: a.anotacao, etiquetas: a.etiquetas.join(', '), pastas: a.pastas })
const paraEnvio = (f: Formulario) => ({ ...f, etiquetas: f.etiquetas.split(',').map(t => t.trim()).filter(Boolean) })

function CamposAnuncio({ f, set, pastas }: { f: Formulario; set: (f: Formulario) => void; pastas: Pasta[] }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <Campo rotulo="Marca"><input className={input} value={f.marca} onChange={e => set({ ...f, marca: e.target.value })} placeholder="Ex.: Natura" /></Campo>
    <Campo rotulo="Plataforma"><select className={input} value={f.plataforma} onChange={e => set({ ...f, plataforma: e.target.value })}>{Object.entries(PLATAFORMAS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Campo>
    <Campo rotulo="Título"><input className={input} value={f.titulo} onChange={e => set({ ...f, titulo: e.target.value })} /></Campo>
    <Campo rotulo="Chamada (CTA)"><input className={input} value={f.cta} onChange={e => set({ ...f, cta: e.target.value })} placeholder="Ex.: Comprar agora" /></Campo>
    <Campo rotulo="Texto do anúncio" largo><textarea className={`${input} h-24 py-2`} value={f.texto} onChange={e => set({ ...f, texto: e.target.value })} /></Campo>
    <Campo rotulo="Link de destino"><input className={input} value={f.link_destino} onChange={e => set({ ...f, link_destino: e.target.value })} placeholder="https://" /></Campo>
    <Campo rotulo="Link do anúncio (onde você viu)"><input className={input} value={f.link_origem} onChange={e => set({ ...f, link_origem: e.target.value })} placeholder="https://www.facebook.com/ads/library/?id=…" /></Campo>
    <Campo rotulo="No ar desde"><input type="date" className={input} value={f.iniciado_em} onChange={e => set({ ...f, iniciado_em: e.target.value })} /></Campo>
    <Campo rotulo="Até"><input type="date" className={input} value={f.encerrado_em} onChange={e => set({ ...f, encerrado_em: e.target.value })} /></Campo>
    <Campo rotulo="Etiquetas (separadas por vírgula)" largo><input className={input} value={f.etiquetas} onChange={e => set({ ...f, etiquetas: e.target.value })} placeholder="gancho forte, ugc, depoimento" /></Campo>
    <Campo rotulo="Anotação da equipe" largo><textarea className={`${input} h-16 py-2`} value={f.anotacao} onChange={e => set({ ...f, anotacao: e.target.value })} /></Campo>
    {pastas.length ? <div className="grid gap-1 text-sm sm:col-span-2"><span className="font-medium text-[#1c1915]">Pastas</span>
      <div className="flex flex-wrap gap-2">{pastas.map(p => { const on = f.pastas.includes(p.id); return <button key={p.id} type="button" aria-pressed={on}
        onClick={() => set({ ...f, pastas: on ? f.pastas.filter(x => x !== p.id) : [...f.pastas, p.id] })}
        className={`h-8 rounded-full border px-3 text-[13px] ${on ? 'border-[#1c1915] bg-[#1c1915] text-white' : 'border-[#e4e4e7] text-[#444] hover:bg-[#f4f4f5]'}`}>{p.nome}</button> })}</div></div> : null}
  </div>
}

const linkOk = (v: string) => { if (!v.trim()) return true; try { return ['http:', 'https:'].includes(new URL(v.trim()).protocol) } catch { return false } }
const ACEITOS = ['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']
/** As mesmas regras do servidor, conferidas antes de enviar os arquivos. */
function conferir(f: Formulario, arquivos: File[]) {
  if (arquivos.some(a => !ACEITOS.includes(a.type))) return 'Envie um vídeo (MP4, MOV, WEBM) ou uma imagem (JPG, PNG, WEBP, GIF).'
  if (arquivos.some(a => a.size > 500 * 1024 * 1024)) return 'Cada arquivo precisa ter até 500 MB.'
  if (arquivos.length > 1 && arquivos.some(a => a.type.startsWith('video/'))) return 'Carrossel aceita só imagens. Envie o vídeo sozinho.'
  if (!linkOk(f.link_destino) || !linkOk(f.link_origem)) return 'Link inválido: use um endereço que comece com http.'
  if (f.iniciado_em && f.encerrado_em && f.encerrado_em < f.iniciado_em) return 'A data de fim não pode ser antes do início.'
  return ''
}

/** Salvar anúncio: escolhe os arquivos (1 = vídeo ou imagem; vários = carrossel), envia direto ao armazenamento e grava. */
function SalvarAnuncio({ pastas, pastaAtual, onClose, onSaved }: { pastas: Pasta[]; pastaAtual: string | null; onClose: () => void; onSaved: () => void }) {
  const [arquivos, setArquivos] = useState<File[]>([])
  const [f, setF] = useState<Formulario>({ ...vazio, pastas: pastaAtual ? [pastaAtual] : [] })
  const [progresso, setProgresso] = useState(''), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  async function salvar(event: FormEvent) {
    event.preventDefault()
    if (!arquivos.length) { setErro('Escolha o vídeo ou as imagens do anúncio.'); return }
    const problema = conferir(f, arquivos)
    if (problema) { setErro(problema); return }
    setSalvando(true); setErro('')
    try {
      const enviados = []
      for (const [i, arquivo] of arquivos.entries()) {
        setProgresso(`Enviando ${i + 1} de ${arquivos.length}…`)
        const envio = await api<{ caminho: string; url: string }>('/api/marketing/swipe/envio', { method: 'POST', body: { nome: arquivo.name, mime: arquivo.type, tamanho: arquivo.size } })
        const r = await fetch(envio.url, { method: 'PUT', headers: { 'content-type': arquivo.type, 'x-upsert': 'false' }, body: arquivo })
        if (!r.ok) throw new Error('O envio do arquivo falhou. Tente de novo.')
        enviados.push({ caminho: envio.caminho, mime: arquivo.type, tamanho: arquivo.size })
      }
      setProgresso('Salvando…')
      await api('/api/marketing/swipe', { method: 'POST', body: { ...paraEnvio(f), arquivos: enviados } })
      onSaved()
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.'); setSalvando(false); setProgresso('') }
  }
  return <Dialog open onOpenChange={open => { if (!open && !salvando) onClose() }}>
    <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>Salvar anúncio</DialogTitle></DialogHeader>
      <form onSubmit={salvar} className="grid gap-4">
        <label className="grid cursor-pointer place-items-center gap-2 rounded-lg border border-dashed border-[#d4d4d8] px-4 py-6 text-center text-sm text-[#5c554b] hover:bg-[#fafafa]">
          <Upload className="size-5" />
          {arquivos.length ? <span><b>{arquivos.length === 1 ? arquivos[0].name : `${arquivos.length} arquivos (carrossel)`}</b></span>
            : <span>Escolha o vídeo ou as imagens do anúncio<br /><span className="text-xs text-[#8e867b]">MP4, MOV, WEBM, JPG, PNG, WEBP ou GIF · até 500 MB · várias imagens viram carrossel</span></span>}
          <input type="file" className="sr-only" aria-label="Arquivos do anúncio" multiple accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,image/webp,image/gif"
            onChange={e => setArquivos([...(e.target.files ?? [])].slice(0, 10))} />
        </label>
        <CamposAnuncio f={f} set={setF} pastas={pastas} />
        {erro ? <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{erro}</p> : null}
        <div className="flex items-center justify-end gap-2">
          {progresso ? <span className="mr-auto text-sm text-[#5c554b]">{progresso}</span> : null}
          <button type="button" onClick={onClose} disabled={salvando} className="h-9 rounded-md border border-[#e4e4e7] px-4 text-sm">Cancelar</button>
          <button type="submit" disabled={salvando} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#1c1915] px-4 text-sm font-semibold text-white disabled:opacity-60">
            {salvando ? <Loader2 className="size-4 animate-spin" /> : null}Salvar no Swipe File</button>
        </div>
      </form>
    </DialogContent>
  </Dialog>
}

/** Detalhe: mídias grandes, dados, pastas e anotação; quem edita pode alterar ou tirar do Swipe File. */
function Detalhe({ id, pastas, podeEditar, onClose, onChanged }: { id: string; pastas: Pasta[]; podeEditar: boolean; onClose: () => void; onChanged: () => void }) {
  const [a, setA] = useState<Anuncio | null>(null), [f, setF] = useState<Formulario | null>(null)
  const [editando, setEditando] = useState(false), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  useEffect(() => { let vivo = true; api<Anuncio>(`/api/marketing/swipe/${id}`).then(x => { if (vivo) { setA(x); setF(doAnuncio(x)) } }, e => { if (vivo) setErro(e.message) }); return () => { vivo = false } }, [id])
  async function salvar() {
    if (!f) return; setSalvando(true); setErro('')
    try { const x = await api<Anuncio>(`/api/marketing/swipe/${id}`, { method: 'PATCH', body: paraEnvio(f) }); setA(x); setF(doAnuncio(x)); setEditando(false); onChanged() }
    catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.') } finally { setSalvando(false) }
  }
  async function excluir() {
    if (!window.confirm('Tirar este anúncio do Swipe File?')) return
    try { await api(`/api/marketing/swipe/${id}`, { method: 'DELETE' }); onChanged(); onClose() } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível excluir.') }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
      <DialogHeader><DialogTitle>{a ? (a.marca || 'Anúncio sem marca') : 'Anúncio'}</DialogTitle></DialogHeader>
      {!a || !f ? (erro ? <p role="alert" className="text-sm text-rose-700">{erro}</p> : <p className="flex items-center gap-2 text-sm text-[#5c554b]"><Loader2 className="size-4 animate-spin" />Carregando…</p>) :
        <div className="grid gap-5 md:grid-cols-[1fr_1.1fr]">
          <div className="grid content-start gap-2">{a.midias.map(m => <div key={m.id} className="overflow-hidden rounded-lg border border-[#e4e4e7]"><Previa midia={m} grande /></div>)}</div>
          <div className="grid content-start gap-4">
            {editando ? <CamposAnuncio f={f} set={setF} pastas={pastas} /> : <>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1">{PLATAFORMAS[a.plataforma] ?? a.plataforma}</span>
                <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1">{FORMATOS[a.formato] ?? a.formato}</span>
                {a.iniciado_em ? <span className="rounded-full bg-[#f4f4f5] px-2.5 py-1">No ar desde {dataBr(a.iniciado_em)}{a.encerrado_em ? ` até ${dataBr(a.encerrado_em)}` : ''}</span> : null}
              </div>
              {a.titulo ? <p className="text-base font-semibold text-[#1c1915]">{a.titulo}</p> : null}
              {a.texto ? <p className="whitespace-pre-wrap text-sm leading-6 text-[#333]">{a.texto}</p> : <p className="text-sm text-[#8e867b]">Sem texto.</p>}
              <dl className="grid gap-1 text-sm">
                {a.cta ? <div><dt className="inline text-[#8e867b]">Chamada: </dt><dd className="inline">{a.cta}</dd></div> : null}
                {a.link_destino ? <div><dt className="inline text-[#8e867b]">Destino: </dt><dd className="inline"><a className="underline" href={a.link_destino} target="_blank" rel="noreferrer">{a.link_destino}</a></dd></div> : null}
                {a.link_origem ? <div><dt className="inline text-[#8e867b]">Visto em: </dt><dd className="inline"><a className="underline" href={a.link_origem} target="_blank" rel="noreferrer">abrir o anúncio original</a></dd></div> : null}
                <div><dt className="inline text-[#8e867b]">Salvo em: </dt><dd className="inline">{dataBr(a.criado_em)}</dd></div>
              </dl>
              {a.etiquetas.length ? <div className="flex flex-wrap gap-1.5">{a.etiquetas.map(t => <span key={t} className="rounded-full border border-[#e4e4e7] px-2 py-0.5 text-xs">#{t}</span>)}</div> : null}
              {a.anotacao ? <p className="rounded-md bg-[#fffbea] px-3 py-2 text-sm text-[#5c4a00]">{a.anotacao}</p> : null}
              {a.pastas.length ? <p className="text-sm text-[#5c554b]">Pastas: {pastas.filter(p => a.pastas.includes(p.id)).map(p => p.nome).join(', ')}</p> : null}
            </>}
            {erro ? <p role="alert" className="text-sm text-rose-700">{erro}</p> : null}
            {podeEditar ? <div className="flex flex-wrap justify-end gap-2">
              {editando ? <>
                <button type="button" onClick={() => { setF(doAnuncio(a)); setEditando(false) }} className="h-9 rounded-md border border-[#e4e4e7] px-4 text-sm">Cancelar</button>
                <button type="button" onClick={() => void salvar()} disabled={salvando} className="h-9 rounded-md bg-[#1c1915] px-4 text-sm font-semibold text-white disabled:opacity-60">Salvar alterações</button>
              </> : <>
                <button type="button" onClick={() => void excluir()} className="mr-auto inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm text-rose-700 hover:bg-rose-50"><Trash2 className="size-4" />Tirar do Swipe File</button>
                <button type="button" onClick={() => setEditando(true)} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#e4e4e7] px-4 text-sm"><Pencil className="size-4" />Editar</button>
              </>}
            </div> : null}
          </div>
        </div>}
    </DialogContent>
  </Dialog>
}

export function SwipeFileView() {
  const { isLoaded, userId } = useAuth()
  const [dados, setDados] = useState<Lista | null>(null), [erro, setErro] = useState('')
  const [pasta, setPasta] = useState<string | null>(null), [autor, setAutor] = useState<'todos' | 'meus' | 'equipe'>('todos')
  const [formato, setFormato] = useState(''), [plataforma, setPlataforma] = useState(''), [marca, setMarca] = useState(''), [busca, setBusca] = useState(''), [pagina, setPagina] = useState(1)
  const [versao, setVersao] = useState(0), [salvando, setSalvando] = useState(false), [aberto, setAberto] = useState<string | null>(null), [aviso, setAviso] = useState('')
  const recarregar = useCallback(() => setVersao(v => v + 1), [])

  const consulta = useMemo(() => {
    const q = new URLSearchParams({ pagina: String(pagina) })
    if (pasta) q.set('pasta', pasta); if (autor !== 'todos') q.set('autor', autor)
    if (formato) q.set('formato', formato); if (plataforma) q.set('plataforma', plataforma); if (marca) q.set('marca', marca); if (busca.trim()) q.set('busca', busca.trim())
    return q.toString()
  }, [autor, busca, formato, marca, pagina, pasta, plataforma])

  useEffect(() => {
    if (!isLoaded || !userId) return
    let vivo = true
    const t = setTimeout(() => {
      api<Lista>(`/api/marketing/swipe?${consulta}`).then(x => { if (vivo) { setDados(x); setErro('') } }, e => { if (vivo) setErro(e.message) })
    }, busca ? 250 : 0)
    return () => { vivo = false; clearTimeout(t) }
  }, [consulta, isLoaded, userId, versao, busca])

  async function pastaAcao(acao: 'criar' | 'renomear' | 'excluir', p?: Pasta) {
    const nome = acao === 'excluir' ? '' : window.prompt(acao === 'criar' ? 'Nome da nova pasta' : 'Novo nome da pasta', p?.nome ?? '')
    if (acao !== 'excluir' && !nome?.trim()) return
    if (acao === 'excluir' && !window.confirm(`Excluir a pasta "${p?.nome}"? Os anúncios continuam no Swipe File.`)) return
    try { await api('/api/marketing/swipe/pastas', { method: 'POST', body: { acao, id: p?.id, nome } }); if (acao === 'excluir' && pasta === p?.id) setPasta(null); recarregar() }
    catch (e) { setAviso(e instanceof Error ? e.message : 'Não foi possível salvar a pasta.') }
  }

  const pastas = dados?.pastas ?? [], podeEditar = dados?.pode_editar ?? false
  const totalPaginas = dados ? Math.max(1, Math.ceil(dados.total / dados.por_pagina)) : 1
  const select = 'h-9 rounded-md border border-[#e4e4e7] bg-white px-2 text-sm'

  return <div className={`${x.raiz} flex min-h-full bg-white`}>
    <aside className="hidden w-56 shrink-0 border-r border-[#ececea] px-3 py-5 md:block" aria-label="Pastas do Swipe File">
      <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-[#8e867b]">Pastas</p>
      <button type="button" onClick={() => { setPasta(null); setPagina(1) }} aria-current={!pasta ? 'page' : undefined}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${!pasta ? 'bg-[#f2f2ef] font-medium' : 'hover:bg-[#f7f7f5]'}`}><Images className="size-4" />Todos os anúncios</button>
      {pastas.map(p => <div key={p.id} className="group flex items-center">
        <button type="button" onClick={() => { setPasta(p.id); setPagina(1) }} aria-current={pasta === p.id ? 'page' : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${pasta === p.id ? 'bg-[#f2f2ef] font-medium' : 'hover:bg-[#f7f7f5]'}`}>
          <Folder className="size-4 shrink-0" /><span className="truncate">{p.nome}</span><span className="ml-auto text-xs text-[#8e867b]">{p.total}</span></button>
        {podeEditar ? <span className="flex gap-0.5 opacity-60 group-hover:opacity-100 focus-within:opacity-100">
          <button type="button" aria-label={`Renomear ${p.nome}`} onClick={() => void pastaAcao('renomear', p)} className="rounded p-1 hover:bg-[#f2f2ef]"><Pencil className="size-3.5" /></button>
          <button type="button" aria-label={`Excluir ${p.nome}`} onClick={() => void pastaAcao('excluir', p)} className="rounded p-1 hover:bg-[#f2f2ef]"><X className="size-3.5" /></button>
        </span> : null}
      </div>)}
      {podeEditar ? <button type="button" onClick={() => void pastaAcao('criar')} className="mt-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-[#5c554b] hover:bg-[#f7f7f5]"><FolderPlus className="size-4" />Nova pasta</button> : null}
    </aside>

    <main className="min-w-0 flex-1 px-5 py-6 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-[#8e867b]">Swipe</p>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1c1915]">Swipe File</h1>
          <p className="mt-1 text-sm text-[#5c554b]">Anúncios que a equipe guardou para se inspirar, organizados em pastas.</p>
        </div>
        {podeEditar ? <button type="button" onClick={() => setSalvando(true)} className="inline-flex h-10 items-center gap-2 rounded-md bg-[#c9f20a] px-4 text-sm font-semibold text-[#142000] hover:bg-[#b9df09]"><Plus className="size-4" />Salvar anúncio</button> : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-b border-[#ececea] pb-3">
        <div className="flex rounded-md border border-[#e4e4e7] p-0.5" role="tablist" aria-label="De quem">
          {([['todos', 'Todos'], ['meus', 'Meus'], ['equipe', 'Da equipe']] as const).map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={autor === v}
            onClick={() => { setAutor(v); setPagina(1) }} className={`h-8 rounded px-3 text-sm ${autor === v ? 'bg-[#1c1915] text-white' : 'text-[#444]'}`}>{l}</button>)}
        </div>
        <label className="relative min-w-[220px] flex-1"><Search className="absolute left-2.5 top-2.5 size-4 text-[#8e867b]" />
          <input aria-label="Buscar" className={`${input} pl-8`} placeholder="Buscar por marca, texto, etiqueta ou anotação" value={busca} onChange={e => { setBusca(e.target.value); setPagina(1) }} /></label>
        <select aria-label="Pasta" className={`${select} md:hidden`} value={pasta ?? ''} onChange={e => { if (e.target.value === '__nova') { void pastaAcao('criar'); return } setPasta(e.target.value || null); setPagina(1) }}>
          <option value="">Todas as pastas</option>{pastas.map(p => <option key={p.id} value={p.id}>{p.nome} ({p.total})</option>)}{podeEditar ? <option value="__nova">+ Nova pasta</option> : null}
        </select>
        <select aria-label="Formato" className={select} value={formato} onChange={e => { setFormato(e.target.value); setPagina(1) }}><option value="">Todos os formatos</option>{Object.entries(FORMATOS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Plataforma" className={select} value={plataforma} onChange={e => { setPlataforma(e.target.value); setPagina(1) }}><option value="">Todas as plataformas</option>{Object.entries(PLATAFORMAS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {dados?.marcas.length ? <select aria-label="Marca" className={select} value={marca} onChange={e => { setMarca(e.target.value); setPagina(1) }}><option value="">Todas as marcas</option>{dados.marcas.map(m => <option key={m} value={m}>{m}</option>)}</select> : null}
      </div>

      {aviso ? <p role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{aviso} <button type="button" className="underline" onClick={() => setAviso('')}>Fechar</button></p> : null}
      {erro ? <p role="alert" className="mt-4 text-sm text-rose-700">{erro}</p> : null}

      {!dados && !erro ? <p className="mt-10 flex items-center justify-center gap-2 text-sm text-[#5c554b]"><Loader2 className="size-4 animate-spin" />Carregando…</p> : null}
      {dados && !dados.anuncios.length ? <div className="mt-16 grid place-items-center gap-2 text-center">
        <Images className="size-8 text-[#b5afa5]" />
        <p className="font-medium text-[#1c1915]">{pasta || busca || formato || plataforma || marca || autor !== 'todos' ? 'Nenhum anúncio com esses filtros' : 'Nenhum anúncio salvo ainda'}</p>
        <p className="max-w-md text-sm text-[#5c554b]">Guarde aqui os anúncios que chamaram sua atenção: envie o vídeo ou as imagens e anote o que funciona neles.</p>
        {podeEditar ? <button type="button" onClick={() => setSalvando(true)} className="mt-2 inline-flex h-9 items-center gap-2 rounded-md border border-[#e4e4e7] px-4 text-sm"><Plus className="size-4" />Salvar anúncio</button> : null}
      </div> : null}

      {dados?.anuncios.length ? <>
        <p className="mt-3 text-sm text-[#8e867b]">{dados.total} anúncio{dados.total === 1 ? '' : 's'}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] sm:gap-4">
          {dados.anuncios.map(a => <button key={a.id} type="button" onClick={() => setAberto(a.id)} className="overflow-hidden rounded-lg border border-[#e4e4e7] bg-white text-left transition hover:shadow-md" aria-label={`Abrir anúncio ${a.marca || 'sem marca'}`}>
            <div className="relative"><Previa midia={a.midias[0]} />
              {a.formato === 'carrossel' ? <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{a.qtd_midias} imagens</span> : null}</div>
            <div className="grid gap-0.5 px-3 py-2.5">
              <span className="truncate text-sm font-semibold text-[#1c1915]">{a.marca || 'Sem marca'}</span>
              <span className="line-clamp-2 text-xs text-[#5c554b]">{a.titulo || a.texto || '—'}</span>
              <span className="mt-1 text-[11px] text-[#8e867b]">{PLATAFORMAS[a.plataforma] ?? a.plataforma} · {FORMATOS[a.formato] ?? a.formato} · salvo em {dataBr(a.criado_em)}</span>
            </div>
          </button>)}
        </div>
        {totalPaginas > 1 ? <div className="mt-6 flex items-center justify-center gap-3 text-sm">
          <button type="button" disabled={pagina <= 1} onClick={() => setPagina(p => p - 1)} className="h-8 rounded-md border border-[#e4e4e7] px-3 disabled:opacity-40">Anterior</button>
          <span>Página {pagina} de {totalPaginas}</span>
          <button type="button" disabled={pagina >= totalPaginas} onClick={() => setPagina(p => p + 1)} className="h-8 rounded-md border border-[#e4e4e7] px-3 disabled:opacity-40">Próxima</button>
        </div> : null}
      </> : null}
    </main>

    {salvando ? <SalvarAnuncio pastas={pastas} pastaAtual={pasta} onClose={() => setSalvando(false)} onSaved={() => { setSalvando(false); setPagina(1); recarregar() }} /> : null}
    {aberto ? <Detalhe id={aberto} pastas={pastas} podeEditar={podeEditar} onClose={() => setAberto(null)} onChanged={recarregar} /> : null}
  </div>
}
