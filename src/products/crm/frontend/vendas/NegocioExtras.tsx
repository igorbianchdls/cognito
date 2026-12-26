'use client'
// O que o painel do negócio ganhou com o CRM completo (pela API v1): empresa, produtos, campos personalizados, histórico
// de etapas e o orçamento/venda no ERP; e a aba Previsão (quanto deve entrar por mês).
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Card, Notice } from '@/products/plataforma/frontend/ui'
import { crm, dataHora, dinheiro, useCampos, useCrm, useMembros } from '../api'
import { EditorCampos } from '../contatos/Campos'

type Item = { nome: string; quantidade: number; valor_unitario: number; desconto_percentual: number; produto_erp_id?: number; servico_erp_id?: number }
type Negocio = { id: string; empresa?: string; empresa_id?: string; contato_id?: string; valor?: number; campos_chaves: Record<string, unknown>; itens: (Item & { total: number })[]
  historico: { em: string; de?: string; para: string; por_id?: string }[]; erp?: { tipo: string; id: number } }
const num = (s: string) => Number(s.replace(/\./g, '').replace(',', '.'))

export function DetalhesNegocio({ id, onChanged }: { id: string; onChanged: () => void }) {
  const n = useCrm<Negocio>(`/negocios/${id}`)
  const membros = useMembros()
  const { campos } = useCampos('negocio')
  const [itens, setItens] = useState<Item[] | null>(null)
  const [valores, setValores] = useState<Record<string, unknown> | null>(null)
  const [empresa, setEmpresa] = useState('')
  const [empresas, setEmpresas] = useState<{ id: string; nome: string }[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const d = n.dados
  // A cada negócio carregado (ou recarregado depois de salvar), os campos editáveis recomeçam dele.
  const [carregado, setCarregado] = useState<Negocio | undefined>(undefined)
  if (d && d !== carregado) { setCarregado(d); setItens(d.itens.map(({ total: _t, ...i }) => i)); setValores({ ...d.campos_chaves }) }
  useEffect(() => {
    if (empresa.trim().length < 2) return
    const t = setTimeout(() => void crm<{ empresas: { id: string; nome: string }[] }>('GET', '/empresas', { busca: empresa.trim(), limite: 8 }).then(r => setEmpresas(r.empresas), () => undefined), 250)
    return () => clearTimeout(t)
  }, [empresa])
  if (!d || !itens || !valores) return n.erro ? <p className="mt-3 text-[12.5px] text-[#a12b2b]">{n.erro}</p> : null
  const total = itens.reduce((t, i) => t + i.quantidade * i.valor_unitario * (1 - i.desconto_percentual / 100), 0)
  const feito = (m: string) => { setMsg(m); n.recarregar(); onChanged() }
  async function salvarItens() { try { await crm('PUT', `/negocios/${id}/itens`, { itens }); feito('Produtos salvos.') } catch (e) { setMsg((e as Error).message) } }
  async function salvarCampos() {
    const mudaram = Object.fromEntries([...new Set([...Object.keys(valores!), ...Object.keys(d!.campos_chaves)])].filter(k => JSON.stringify(valores![k] ?? null) !== JSON.stringify(d!.campos_chaves[k] ?? null)).map(k => [k, valores![k] ?? null]))
    if (!Object.keys(mudaram).length) return
    try { await crm('PATCH', `/negocios/${id}`, { campos: mudaram }); feito('Campos salvos.') } catch (e) { setMsg((e as Error).message) }
  }
  return <div className="mt-5 grid gap-4 border-t border-[#f2f2f4] pt-3 text-[13px]">
    <div><p className="mb-1 font-semibold">Empresa</p>
      {d.empresa ? <p className="flex items-center gap-2 rounded-lg border border-[#e5e5ea] px-2.5 py-1.5"><Link href={`/crm/empresas/${d.empresa_id}`} className="flex-1 truncate underline">{d.empresa}</Link>
        <button type="button" aria-label="Tirar empresa" className="text-[#a33]" onClick={async () => { try { await crm('PATCH', `/negocios/${id}`, { empresa_id: null }); feito('Empresa tirada.') } catch (e) { setMsg((e as Error).message) } }}>✕</button></p> : <>
        <input value={empresa} onChange={e => setEmpresa(e.target.value)} placeholder="Buscar empresa" aria-label="Buscar empresa" className="h-8 w-full rounded-md border border-[#e2e2e2] px-2" />
        {empresa.trim().length >= 2 ? <ul className="mt-1 rounded-lg border border-[#e5e5ea]">{empresas.map(c => <li key={c.id}><button type="button" className="block w-full px-2.5 py-1.5 text-left hover:bg-[#f2f2f4]"
          onClick={async () => { try { await crm('PATCH', `/negocios/${id}`, { empresa_id: c.id }); setEmpresa(''); feito('Empresa ligada.') } catch (e) { setMsg((e as Error).message) } }}>{c.nome}</button></li>)}
          {!empresas.length ? <li className="px-2.5 py-1.5 text-[#8e8e93]">Nenhuma. <Link href="/crm/empresas" className="underline">Criar</Link></li> : null}</ul> : null}</>}
    </div>
    <div><p className="mb-1 flex items-baseline font-semibold"><span className="flex-1">Produtos e serviços</span><span className="text-[12px] font-normal text-[#636366]">{dinheiro(total)}</span></p>
      <ul className="grid gap-1.5">{itens.map((it, i) => <li key={i} className="grid grid-cols-[1fr_48px_76px_44px_20px] items-center gap-1">
        <input value={it.nome} onChange={e => setItens(itens.map((x, j) => j === i ? { ...x, nome: e.target.value } : x))} aria-label="Produto" className="h-8 min-w-0 rounded-md border border-[#e2e2e2] px-1.5" />
        <input value={it.quantidade} onChange={e => setItens(itens.map((x, j) => j === i ? { ...x, quantidade: num(e.target.value) || 0 } : x))} inputMode="decimal" aria-label="Quantidade" title="Quantidade" className="h-8 rounded-md border border-[#e2e2e2] px-1" />
        <input value={it.valor_unitario} onChange={e => setItens(itens.map((x, j) => j === i ? { ...x, valor_unitario: num(e.target.value) || 0 } : x))} inputMode="decimal" aria-label="Preço unitário" title="Preço unitário (R$)" className="h-8 rounded-md border border-[#e2e2e2] px-1" />
        <input value={it.desconto_percentual} onChange={e => setItens(itens.map((x, j) => j === i ? { ...x, desconto_percentual: Math.min(100, num(e.target.value) || 0) } : x))} inputMode="decimal" aria-label="Desconto (%)" title="Desconto (%)" className="h-8 rounded-md border border-[#e2e2e2] px-1" />
        <button type="button" aria-label="Tirar item" onClick={() => setItens(itens.filter((_, j) => j !== i))} className="text-[#c7c7cc] hover:text-[#a33]">✕</button>
        <span className="col-span-4 text-[11.5px] text-[#8e8e93]">{it.produto_erp_id ? `Produto ${it.produto_erp_id} do ERP` : it.servico_erp_id ? `Serviço ${it.servico_erp_id} do ERP` : 'Fora do ERP (não entra no orçamento)'}</span>
      </li>)}</ul>
      <BuscaErp onEscolher={i => setItens([...itens, { nome: i.nome, quantidade: 1, valor_unitario: i.preco, desconto_percentual: 0, ...(i.tipo === 'servico' ? { servico_erp_id: i.id } : { produto_erp_id: i.id }) }])} />
      <div className="mt-1.5 flex gap-2"><button type="button" onClick={() => setItens([...itens, { nome: '', quantidade: 1, valor_unitario: 0, desconto_percentual: 0 }])} className="text-[#2563eb] underline">+ item avulso</button>
        {JSON.stringify(itens) !== JSON.stringify(d.itens.map(({ total: _t, ...i }) => i)) ? <button type="button" onClick={() => void salvarItens()} className="ml-auto h-8 rounded-md bg-[#111] px-3 text-white">Salvar produtos</button> : null}</div>
      {itens.length ? <p className="mt-1 text-[11.5px] text-[#8e8e93]">Com produtos, o valor do negócio é a soma (qtd × preço − desconto).</p> : null}
    </div>
    {campos.length ? <div><p className="mb-1 font-semibold">Campos</p><EditorCampos campos={campos} valores={valores} onChange={setValores} />
      <button type="button" onClick={() => void salvarCampos()} className="mt-2 h-8 rounded-md border border-[#e2e2e2] px-3">Salvar campos</button></div> : null}
    <div><p className="mb-1 font-semibold">ERP</p>
      {d.erp ? <p>{d.erp.tipo === 'venda' ? 'Venda' : 'Orçamento'} <Link className="underline" href={`/erp/vendas/${d.erp.tipo === 'venda' ? 'pedidos' : 'orcamentos'}?id=${d.erp.id}`}>nº {d.erp.id}</Link> criado no ERP.</p> :
        <div className="flex gap-2">{(['orcamento', 'venda'] as const).map(t => <button key={t} type="button" className="h-8 rounded-md border border-[#e2e2e2] px-3" onClick={async () => {
          if (!window.confirm(`Criar ${t === 'venda' ? 'uma venda' : 'um orçamento'} no ERP com os produtos deste negócio?`)) return
          try { const r = await crm<{ erp_id: number }>('POST', `/negocios/${id}/erp`, { tipo: t }); feito(`${t === 'venda' ? 'Venda' : 'Orçamento'} ${r.erp_id} criado no ERP.`) } catch (e) { setMsg((e as Error).message) }
        }}>{t === 'venda' ? 'Gerar venda' : 'Gerar orçamento'}</button>)}</div>}
    </div>
    <div><p className="mb-1 font-semibold">Histórico</p><ol className="grid gap-0.5 text-[12.5px]">{d.historico.map((h, i) => <li key={i} className="text-[#555]"><span className="text-[#8e8e93]">{dataHora(h.em)}</span> · {h.de ? `${h.de} → ` : 'Criado em '}<b className="font-medium">{h.para}</b>{h.por_id ? ` · ${membros.find(m => m.id === h.por_id)?.name ?? 'equipe'}` : ''}</li>)}</ol></div>
    {msg ? <p role="status" className="text-[12.5px] text-[#555]">{msg}</p> : null}
  </div>
}

type Mes = { mes: string; negocios_abertos: number; valor: number; valor_ponderado: number; ganhos: number; valor_ganho: number }
export function Previsao() {
  const membros = useMembros()
  const [meses, setMeses] = useState(6)
  const r = useCrm<{ meses: Mes[]; previsao_vencida: { negocios: number; valor: number }; por_responsavel: { responsavel_id: string; negocios_abertos: number; valor: number; valor_ponderado: number }[]; observacao: string }>('/negocios/previsao', { meses })
  if (!r.dados) return <div className="p-6"><Notice>{r.erro ?? 'Carregando…'}</Notice></div>
  const max = Math.max(1, ...r.dados.meses.map(m => Math.max(m.valor, m.valor_ganho)))
  const nomeMes = (m: string) => new Date(m + '-15').toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
  return <div className="mx-auto grid w-full max-w-5xl gap-4 overflow-y-auto px-4 py-5">
    <div className="flex flex-wrap items-center gap-2 text-[13px]"><span className="text-[#636366]">Próximos</span>
      {[3, 6, 12].map(n => <button key={n} type="button" aria-pressed={meses === n} onClick={() => setMeses(n)} className={`h-8 rounded-lg border px-3 ${meses === n ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2] bg-white'}`}>{n} meses</button>)}</div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Card title="Em aberto no período"><p className="text-[22px] font-semibold">{dinheiro(r.dados.meses.reduce((t, m) => t + m.valor, 0))}</p></Card>
      <Card title="Ponderado (× probabilidade)"><p className="text-[22px] font-semibold">{dinheiro(r.dados.meses.reduce((t, m) => t + m.valor_ponderado, 0))}</p></Card>
      <Card title="Previsão vencida"><p className="text-[22px] font-semibold">{dinheiro(r.dados.previsao_vencida.valor)}</p><p className="text-[12px] text-[#8e8e93]">{r.dados.previsao_vencida.negocios} negócio(s) com a data já passada</p></Card>
    </div>
    <Card title="Por mês">
      <div className="mb-2 flex gap-4 text-[12px] text-[#636366]"><span><i className="mr-1 inline-block size-2.5 rounded-sm bg-[#c9d8f5]" />Em aberto</span><span><i className="mr-1 inline-block size-2.5 rounded-sm bg-[#2563eb]" />Ponderado</span><span><i className="mr-1 inline-block size-2.5 rounded-sm bg-[#16a34a]" />Ganho</span></div>
      <ul className="grid gap-2">{r.dados.meses.map(m => <li key={m.mes} className="grid grid-cols-[60px_1fr_110px] items-center gap-3 text-[13px]">
        <span className="capitalize text-[#636366]">{nomeMes(m.mes)}</span>
        <span className="grid gap-1">
          <span className="relative h-3 rounded bg-[#f2f2f4]"><span className="absolute inset-y-0 left-0 rounded bg-[#c9d8f5]" style={{ width: `${(m.valor / max) * 100}%` }} /><span className="absolute inset-y-0 left-0 rounded bg-[#2563eb]" style={{ width: `${(m.valor_ponderado / max) * 100}%` }} /></span>
          {m.valor_ganho ? <span className="h-1.5 rounded bg-[#16a34a]" style={{ width: `${(m.valor_ganho / max) * 100}%` }} /> : null}
        </span>
        <span className="text-right"><b className="font-medium">{dinheiro(m.valor_ponderado)}</b><span className="block text-[11.5px] text-[#8e8e93]">{m.negocios_abertos} aberto(s){m.valor_ganho ? ` · ${dinheiro(m.valor_ganho)} ganho` : ''}</span></span>
      </li>)}</ul>
      <p className="mt-3 text-[12px] text-[#8e8e93]">{r.dados.observacao} Ajuste a probabilidade de cada etapa em Funil → Etapas.</p>
    </Card>
    <Card title="Por responsável">{r.dados.por_responsavel.length ? <table className="w-full text-left text-[13px]"><thead className="text-[12px] text-[#8e8e93]"><tr><th className="py-1 font-medium">Pessoa</th><th className="py-1 text-right font-medium">Abertos</th><th className="py-1 text-right font-medium">Valor</th><th className="py-1 text-right font-medium">Ponderado</th></tr></thead>
      <tbody>{r.dados.por_responsavel.map(p => <tr key={p.responsavel_id} className="border-t border-[#f2f2f4]"><td className="py-1.5">{p.responsavel_id === 'ninguem' ? 'Sem responsável' : membros.find(m => m.id === p.responsavel_id)?.name ?? 'Equipe'}</td>
        <td className="py-1.5 text-right">{p.negocios_abertos}</td><td className="py-1.5 text-right">{dinheiro(p.valor)}</td><td className="py-1.5 text-right font-medium">{dinheiro(p.valor_ponderado)}</td></tr>)}</tbody></table> : <p className="text-[13px] text-[#8e8e93]">Nenhum negócio aberto.</p>}</Card>
  </div>
}

/** Busca produtos e serviços do ERP pelo nome ou código, com o preço do cadastro. */
function BuscaErp({ onEscolher }: { onEscolher: (i: { tipo: 'produto' | 'servico'; id: number; nome: string; preco: number }) => void }) {
  const [busca, setBusca] = useState('')
  const [achados, setAchados] = useState<{ tipo: 'produto' | 'servico'; id: number; nome: string; preco: number; codigo?: string }[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const curta = busca.trim().length < 2
  // Com menos de 2 letras a lista some (e o resultado antigo não volta antes da busca nova).
  if (curta && achados) setAchados(null)
  const itens = curta ? null : achados
  useEffect(() => {
    if (busca.trim().length < 2) return
    const t = setTimeout(() => void crm<{ itens: NonNullable<typeof achados> }>('GET', '/erp/itens', { busca: busca.trim() }).then(r => { setAchados(r.itens); setErro(null) }, e => setErro((e as Error).message)), 300)
    return () => clearTimeout(t)
  }, [busca])
  return <div className="mt-2">
    <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Adicionar produto ou serviço do ERP…" aria-label="Buscar produto do ERP" className="h-8 w-full rounded-md border border-[#e2e2e2] px-2" />
    {erro ? <p className="mt-1 text-[12px] text-[#a12b2b]">{erro}</p> : itens ? <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-[#e5e5ea]">{itens.map(i => <li key={`${i.tipo}${i.id}`}>
      <button type="button" onClick={() => { onEscolher(i); setBusca('') }} className="flex w-full items-baseline gap-2 px-2.5 py-1.5 text-left hover:bg-[#f2f2f4]"><span className="flex-1 truncate">{i.nome}{i.codigo ? <span className="ml-1 text-[11px] text-[#8e8e93]">{i.codigo}</span> : null}</span>
        <span className="text-[11px] text-[#8e8e93]">{i.tipo === 'servico' ? 'serviço' : 'produto'}</span><b className="font-medium">{dinheiro(i.preco)}</b></button></li>)}
      {!itens.length ? <li className="px-2.5 py-1.5 text-[#8e8e93]">Nada encontrado no ERP.</li> : null}</ul> : null}
  </div>
}
