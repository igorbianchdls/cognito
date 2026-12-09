'use client'
// Criativos: biblioteca com desempenho, formulário (Drive, Editor, Vídeos ou link) e exportação de imagens em 1:1, 4:5 e
// 9:16 (recorte no navegador, ponto de foco escolhido pela pessoa). Vídeo é reformatado no Editor.
import Link from 'next/link'
import { useState } from 'react'
import { Card, Notice, Page, campoCls, perigo, primario, secundario } from '@/products/analytics/frontend/ui'
import { chamar, useApi } from '@/products/automacoes/frontend/api'
import { ComConexao, brl, n0, pc } from './comum'

export type Criativo = { id: string; nome: string; tipo: 'imagem' | 'video'; origem: string; ref: string | null; previa: string | null; texto: string; titulo: string; link: string | null; cta: string
  formatos: Record<string, string>; campanhas: number; impressoes: number; cliques: number; leads: number; compras: number; ctr: number | null; gasto?: number; cpl?: number | null; roas?: number | null }
type Fontes = { drive: { id: string; nome: string; tipo: string; previa: string | null }[]; videos: { id: string; nome: string; tipo: string; formato: string; previa: string | null }[] }
export const useCriativos = () => useApi<{ criativos: Criativo[]; ctas: Record<string, string>; papel: { editar: boolean; gerente: boolean } }>('/api/marketing/anuncios/criativos')
const campo = `${campoCls} mt-1 w-full`
const FORMATOS: [string, number, number][] = [['1:1', 1080, 1080], ['4:5', 1080, 1350], ['9:16', 1080, 1920]]

export function CriativosPagina() {
  return <Page title="Criativos" subtitle="Imagens e vídeos dos anúncios, com o desempenho de cada um. Use o que sai do Editor, de Vídeos ou do Drive."><ComConexao>{() => <Biblioteca />}</ComConexao></Page>
}

function Biblioteca() {
  const { dados, erro, recarregar } = useCriativos()
  const [aberto, setAberto] = useState<Partial<Criativo> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  if (erro) return <Notice tone="error">{erro}</Notice>
  if (!dados) return <Notice>Carregando…</Notice>
  if (aberto) return <CriativoForm inicial={aberto} ctas={dados.ctas} onFechar={m => { setAberto(null); if (m) setMsg(m); recarregar() }} />
  const g = dados.papel.gerente
  return (
    <div className="grid gap-4">
      {msg ? <p role="status" className="rounded-xl border border-[#ececec] bg-white px-4 py-3 text-[14px]">{msg}</p> : null}
      <div className="flex justify-end">{dados.papel.editar ? <button type="button" onClick={() => setAberto({ cta: 'LEARN_MORE' })} className={primario}>Novo criativo</button> : null}</div>
      {!dados.criativos.length ? <Notice>Nenhum criativo ainda. Exporte um vídeo no Editor (vai para o Drive), gere em Vídeos, ou use o link de uma imagem.</Notice> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {dados.criativos.map(c => (
            <article key={c.id} className="overflow-hidden rounded-2xl border border-[#ececec] bg-white">
              <Midia c={c} className="aspect-square w-full bg-[#f4f4f5] object-cover" />
              <div className="grid gap-1 p-3 text-[13px]">
                <b className="text-[#111]">{c.nome}</b>
                <p className="line-clamp-2 text-[#555]">{c.texto || <i>sem texto</i>}</p>
                <dl className="mt-1 grid grid-cols-3 gap-1 text-[11.5px] text-[#777]">
                  <div><dt>Campanhas</dt><dd className="text-[13px] font-medium text-[#111]">{c.campanhas}</dd></div>
                  <div><dt>CTR</dt><dd className="text-[13px] font-medium text-[#111]">{pc(c.ctr)}</dd></div>
                  <div><dt>{g ? 'CPL' : 'Leads'}</dt><dd className="text-[13px] font-medium text-[#111]">{g ? brl(c.cpl) : n0(c.leads)}</dd></div>
                </dl>
                <div className="mt-1 flex gap-3 text-[12.5px]">
                  {dados.papel.editar ? <button type="button" onClick={() => setAberto(c)} className="underline">Editar</button> : null}
                  {c.tipo === 'imagem' && c.previa ? <Exportar c={c} /> : null}
                  {c.tipo === 'video' ? <Link href="/marketing/editor" className="underline" title="Abra o vídeo no Editor e exporte em 9:16, 1:1 ou 4:5">Reformatar no Editor</Link> : null}
                </div>
              </div>
            </article>))}
        </div>)}
    </div>
  )
}

function Midia({ c, className }: { c: Pick<Criativo, 'tipo' | 'previa' | 'nome'>; className: string }) {
  if (!c.previa) return <div className={`${className} grid place-items-center text-[12px] text-[#999]`}>{c.tipo === 'video' ? 'Vídeo' : 'Imagem'}</div>
  return c.tipo === 'video' ? <video src={c.previa} className={className} muted playsInline controls preload="metadata" /> : <img src={c.previa} alt={c.nome} className={className} /> // eslint-disable-line @next/next/no-img-element
}

/** Recorta a imagem nos três formatos dos anúncios e baixa (o servidor não mexe na imagem). */
function Exportar({ c }: { c: Criativo }) {
  const [foco, setFoco] = useState(50)
  const [aberto, setAberto] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  async function baixar(nome: string, w: number, h: number) {
    const img = new Image(); img.crossOrigin = 'anonymous'; img.src = c.previa!
    try { await img.decode() } catch { return setMsg('Não deu para abrir a imagem para recortar.') }
    const alvo = w / h, orig = img.width / img.height
    const [sw, sh] = orig > alvo ? [img.height * alvo, img.height] : [img.width, img.width / alvo]
    const sx = (img.width - sw) * (orig > alvo ? foco / 100 : 0.5), sy = (img.height - sh) * (orig > alvo ? 0.5 : foco / 100)
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h
    cv.getContext('2d')!.drawImage(img, sx, sy, sw, sh, 0, 0, w, h)
    try {
      const blob = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/jpeg', 0.92))
      if (!blob) throw new Error()
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${c.nome.replace(/[^\w-]+/g, '_')}_${nome.replace(':', 'x')}.jpg`; a.click(); URL.revokeObjectURL(a.href)
    } catch { setMsg('O navegador bloqueou o recorte desta imagem (origem externa). Baixe a imagem e envie para o Drive.') }
  }
  if (!aberto) return <button type="button" onClick={() => setAberto(true)} className="underline">Exportar formatos</button>
  return (
    <div className="grid w-full gap-1.5 rounded-lg bg-[#fafafa] p-2">
      <label className="text-[12px] text-[#555]">Ponto de foco do recorte<input type="range" min={0} max={100} value={foco} onChange={e => setFoco(Number(e.target.value))} className="w-full" /></label>
      <div className="flex flex-wrap gap-1.5">{FORMATOS.map(([n, w, h]) => <button key={n} type="button" onClick={() => void baixar(n, w, h)} className={secundario}>{n}</button>)}</div>
      {msg ? <p className="text-[12px] text-[#a33]">{msg}</p> : null}
    </div>
  )
}

/** Formulário do criativo; também usado dentro do assistente de campanha (onFechar devolve o id criado). */
export function CriativoForm({ inicial, ctas, onFechar }: { inicial: Partial<Criativo>; ctas: Record<string, string>; onFechar: (msg?: string, id?: string) => void }) {
  const { dados: fontes } = useApi<Fontes>('/api/marketing/anuncios/fontes')
  const [f, setF] = useState({ id: inicial.id, nome: inicial.nome ?? '', origem: inicial.origem ?? 'drive', ref: inicial.ref ?? '', midia_url: '', tipo: inicial.tipo ?? 'imagem',
    texto: inicial.texto ?? '', titulo: inicial.titulo ?? '', link: inicial.link ?? '', cta: inicial.cta ?? 'LEARN_MORE' })
  const [msg, setMsg] = useState<string | null>(null)
  async function salvar() {
    const r = await chamar<{ id: string }>('POST', '/api/marketing/anuncios/criativos', { ...f, link: f.link || undefined, midia_url: f.origem === 'link' ? f.midia_url : undefined })
    if (r.ok) onFechar('Criativo salvo.', r.dados.id); else setMsg(r.erro)
  }
  async function excluir() {
    if (!f.id || !window.confirm(`Excluir o criativo "${f.nome}"?`)) return
    const r = await chamar('DELETE', `/api/marketing/anuncios/criativos/${f.id}`)
    if (r.ok) onFechar('Criativo excluído.'); else setMsg(r.erro)
  }
  const lista = f.origem === 'video' ? fontes?.videos ?? [] : fontes?.drive ?? []
  const escolhido = lista.find(x => x.id === f.ref)
  return (
    <Card title={f.id ? 'Editar criativo' : 'Novo criativo'} className="max-w-3xl">
      <div className="grid gap-3 text-[13px] text-[#555]">
        <label>Nome<input value={f.nome} maxLength={120} onChange={e => setF({ ...f, nome: e.target.value })} className={campo} placeholder="Ex.: Verão — vídeo vertical" /></label>
        <div role="radiogroup" aria-label="De onde vem" className="flex flex-wrap gap-1.5">
          {([['drive', 'Drive e Editor'], ['video', 'Vídeos (IA)'], ['link', 'Link']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.origem === k} onClick={() => setF({ ...f, origem: k, ref: '' })} className={`${f.origem === k ? primario : secundario}`}>{l}</button>))}
        </div>
        {f.origem === 'link' ? (
          <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
            <label>Endereço https da imagem ou do vídeo<input value={f.midia_url} onChange={e => setF({ ...f, midia_url: e.target.value })} className={campo} placeholder="https://…/imagem.jpg" /></label>
            <label>Tipo<select value={f.tipo} onChange={e => setF({ ...f, tipo: e.target.value as 'imagem' })} className={campo}><option value="imagem">Imagem</option><option value="video">Vídeo</option></select></label>
          </div>
        ) : !fontes ? <p>Carregando arquivos…</p> : !lista.length ? <p className="rounded-lg bg-[#fafafa] p-3">{f.origem === 'video' ? <>Nenhum vídeo pronto. Gere em <Link href="/marketing/videos" className="underline">Vídeos</Link>.</> : <>Nenhuma imagem ou vídeo no Drive. Exporte do <Link href="/marketing/editor" className="underline">Editor</Link> ou envie para o Drive.</>}</p> : (
          <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
            {lista.map(x => (
              <button key={x.id} type="button" onClick={() => setF({ ...f, ref: x.id, nome: f.nome || x.nome.slice(0, 120) })} aria-pressed={f.ref === x.id}
                className={`overflow-hidden rounded-lg border text-left ${f.ref === x.id ? 'border-[#111] ring-2 ring-[#111]/15' : 'border-[#ececef]'}`}>
                <Midia c={{ tipo: x.tipo as 'imagem', previa: x.previa, nome: x.nome }} className="aspect-square w-full bg-[#f4f4f5] object-cover" />
                <span className="block truncate px-1.5 py-1 text-[11px]">{x.nome}</span>
              </button>))}
          </div>)}
        {f.origem !== 'link' && f.ref && !escolhido && inicial.ref === f.ref ? <p className="text-[12px] text-[#888]">Arquivo atual mantido.</p> : null}
        <label>Texto principal<textarea value={f.texto} maxLength={2000} rows={3} onChange={e => setF({ ...f, texto: e.target.value })} className={`${campo} h-auto py-2`} placeholder="O que aparece acima da imagem" /></label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label>Título<input value={f.titulo} maxLength={255} onChange={e => setF({ ...f, titulo: e.target.value })} className={campo} /></label>
          <label>Botão<select value={f.cta} onChange={e => setF({ ...f, cta: e.target.value })} className={campo}>{Object.entries(ctas).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
        <label>Link de destino (site, loja, página de vendas)<input value={f.link} onChange={e => setF({ ...f, link: e.target.value })} className={campo} placeholder="https://" /></label>
        {msg ? <p role="alert" className="text-[#a33]">{msg}</p> : null}
        <div className="flex flex-wrap gap-2 border-t border-[#f2f2f4] pt-3">
          <button type="button" disabled={!f.nome.trim() || (f.origem === 'link' ? !f.midia_url : !f.ref)} onClick={() => void salvar()} className={primario}>Salvar criativo</button>
          <button type="button" onClick={() => onFechar()} className={secundario}>Voltar</button>
          {f.id ? <button type="button" onClick={() => void excluir()} className={`${perigo} ml-auto`}>Excluir</button> : null}
        </div>
      </div>
    </Card>
  )
}
