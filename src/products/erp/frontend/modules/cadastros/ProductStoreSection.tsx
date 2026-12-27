'use client'

// Fotos e variações de um produto já salvo. Ficam fora do formulário: cada ação grava na hora.
import { useEffect, useState } from 'react'
import { ArrowLeft, Loader2, Trash2, Upload } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ErpFormSection } from '@/products/erp/frontend/components/ErpFullForm'
import { DialogError, currency, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'

type Foto = { id: string; nome: string; url: string }
type Variacao = { id: string; nome: string; sku: string; preco: number; atributos: { nome: string; valor: string }[]; disponivel: number | null; ativo: boolean }

export function ProductStoreSection({ id, formato }: { id: string; formato: string }) {
  return <><Fotos id={id} />{formato === 'variacao' ? null : <Variacoes id={id} />}</>
}

function Fotos({ id }: { id: string }) {
  const [fotos, setFotos] = useState<Foto[] | null>(null), [ocupado, setOcupado] = useState(false), [error, setError] = useState<string | null>(null), url = `/api/erp/produtos/${id}/fotos`
  useEffect(() => { erpJson<{ records: Foto[] }>(url).then(r => setFotos(r.records)).catch(e => { setFotos([]); setError(errorMessage(e, 'Não foi possível carregar as fotos.')) }) }, [url])
  async function agir(fn: () => Promise<{ records: Foto[] }>) {
    setOcupado(true); setError(null)
    try { setFotos((await fn()).records) } catch (e) { setError(errorMessage(e, 'Não foi possível concluir.')) } finally { setOcupado(false) }
  }
  const enviar = (arquivos: File[]) => agir(async () => {
    let r = { records: fotos ?? [] }
    for (const f of arquivos) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) throw new Error(`${f.name}: envie JPG, PNG ou WEBP.`)
      if (f.size > 10 * 1024 * 1024) throw new Error(`${f.name}: o limite é 10 MB.`)
      const p = await erpJson<{ foto_id: string; upload_url: string }>(url, { method: 'POST', body: { nome: f.name.slice(0, 200), mime_type: f.type, tamanho: f.size } })
      if (!(await fetch(p.upload_url, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } })).ok) throw new Error(`${f.name}: o envio falhou. Tente de novo.`)
      r = await erpJson<{ records: Foto[] }>(url, { method: 'PATCH', body: { confirmar: Number(p.foto_id) } })
    }
    return r
  })
  const antes = (n: number) => { const o = fotos!.map(f => Number(f.id));[o[n - 1], o[n]] = [o[n], o[n - 1]]; return agir(() => erpJson(url, { method: 'PATCH', body: { ordem: o } })) }
  return <ErpFormSection title="Fotos" description="A primeira é a capa. Vão junto ao publicar o produto na loja virtual.">
    <div className="flex flex-wrap gap-3">
      {fotos?.map((f, n) => <figure key={f.id} className="relative size-28 overflow-hidden rounded-md border border-[#e6e9ee]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={f.url} alt={f.nome} className="size-full object-cover" />
        <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/50 px-1 text-white">
          <button type="button" aria-label={`Passar ${f.nome} para antes`} className="p-1 disabled:opacity-30" disabled={ocupado || n === 0} onClick={() => void antes(n)}><ArrowLeft className="size-4" /></button>
          <button type="button" aria-label={`Excluir ${f.nome}`} className="p-1" disabled={ocupado} onClick={() => void agir(() => erpJson(`${url}?foto=${f.id}`, { method: 'DELETE' }))}><Trash2 className="size-4" /></button></div>
      </figure>)}
      <label className="grid size-28 cursor-pointer place-items-center rounded-md border border-dashed border-[#c9ced6] text-center text-[13px] text-[#5f6670] hover:bg-[#f6f8fb]">
        {ocupado || !fotos ? <Loader2 className="size-5 animate-spin" /> : <span><Upload className="mx-auto mb-1 size-5" />Adicionar</span>}
        <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp" multiple disabled={ocupado || !fotos} onChange={e => { const a = [...(e.target.files ?? [])]; e.target.value = ''; if (a.length) void enviar(a) }} /></label>
    </div><DialogError error={error} />
  </ErpFormSection>
}

function Variacoes({ id }: { id: string }) {
  const [lista, setLista] = useState<Variacao[]>([]), [linhas, setLinhas] = useState([{ nome: 'Cor', opcoes: '' }, { nome: 'Tamanho', opcoes: '' }])
  const [ocupado, setOcupado] = useState(false), [error, setError] = useState<string | null>(null), url = `/api/erp/produtos/${id}/variacoes`
  useEffect(() => { erpJson<{ records: Variacao[] }>(url).then(r => { setLista(r.records); if (r.records[0]) setLinhas(r.records[0].atributos.map(a => ({ nome: a.nome, opcoes: '' }))) }).catch(() => {}) }, [url])
  const atributos = linhas.map(l => ({ nome: l.nome.trim(), opcoes: l.opcoes.split(',').map(o => o.trim()).filter(Boolean) })).filter(l => l.nome && l.opcoes.length)
  async function gerar() {
    setOcupado(true); setError(null)
    try { setLista((await erpJson<{ records: Variacao[] }>(url, { method: 'POST', body: { atributos } })).records); setLinhas(l => l.map(x => ({ ...x, opcoes: '' }))) }
    catch (e) { setError(errorMessage(e, 'Não foi possível gerar as variações.')) } finally { setOcupado(false) }
  }
  return <ErpFormSection title="Variações" collapsible defaultOpen={lista.length > 0} description="Cada combinação vira um produto com SKU, preço e estoque próprios. O produto principal passa a só agrupar e deixa de ter estoque.">
    {lista.length ? <ul className="mb-4 divide-y divide-[#eef0f3] rounded-md border border-[#e6e9ee] text-[14px]">{lista.map(v => <li key={v.id} className="flex flex-wrap items-center gap-3 px-3 py-2"><span className="min-w-0 flex-1 font-medium">{v.atributos.map(a => a.valor).join(' / ')}</span>
      <span className="text-gray-500">{v.sku}</span><span className="tabular-nums">{currency(v.preco)}</span><span className="w-28 text-right text-gray-500">{v.disponivel == null ? '' : `${v.disponivel.toLocaleString('pt-BR')} em estoque`}</span></li>)}</ul> : null}
    <div className="grid gap-2">{linhas.map((l, n) => <div key={n} className="grid gap-2 md:grid-cols-[200px_1fr]">
      <input aria-label={`Característica ${n + 1}`} className={inputClass} maxLength={40} disabled={lista.length > 0} value={l.nome} onChange={e => setLinhas(x => x.map((y, i) => i === n ? { ...y, nome: e.target.value } : y))} />
      <input aria-label={`Opções de ${l.nome || `característica ${n + 1}`}`} className={inputClass} placeholder="Separe por vírgula: Azul, Preto" value={l.opcoes} onChange={e => setLinhas(x => x.map((y, i) => i === n ? { ...y, opcoes: e.target.value } : y))} /></div>)}</div>
    <div className="mt-3 flex items-center gap-3"><Button type="button" variant="outline" disabled={ocupado || !atributos.length} onClick={() => void gerar()}>{ocupado ? <Loader2 className="size-4 animate-spin" /> : null}Gerar variações</Button>
      {atributos.length ? <span className="text-[13px] text-gray-500">{atributos.reduce((t, a) => t * new Set(a.opcoes).size, 1)} combinação(ões)</span> : null}</div>
    <div className="mt-3"><DialogError error={error} /></div>
  </ErpFormSection>
}
