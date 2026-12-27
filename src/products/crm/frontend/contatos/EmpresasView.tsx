'use client'
// Empresas (clientes B2B): lista com busca e ficha com pessoas, negócios, atividades, campos personalizados e ERP.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Card, Notice, Page } from '@/products/plataforma/frontend/ui'
import { crm, dinheiro, useCampos, useCrm, useMembros } from '../api'
import { campoCls, EditorCampos, ListaAtividades, MostrarCampos, NovaAtividade, type Atividade } from './Campos'

type Empresa = { id: string; nome: string; cnpj_cpf?: string; dominio?: string; telefone?: string; email?: string; setor?: string; porte?: string; cidade?: string; uf?: string
  responsavel_id?: string; cliente_erp_id?: number; contatos: number; negocios_abertos: number; valor_aberto?: number; criada_em: string }
const CAMPOS: [keyof Empresa | 'anotacoes', string][] = [['nome', 'Nome'], ['cnpj_cpf', 'CNPJ/CPF'], ['dominio', 'Site'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['setor', 'Setor'], ['cidade', 'Cidade'], ['uf', 'Estado']]

export function EmpresasView() {
  const router = useRouter()
  const [busca, setBusca] = useState('')
  const [pagina, setPagina] = useState(1)
  const lista = useCrm<{ empresas: Empresa[]; total: number; tem_mais: boolean }>('/empresas', { busca: busca.trim() || undefined, pagina, limite: 50, ordenar: 'nome' })
  const [nova, setNova] = useState<Record<string, string> | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  async function criar() {
    try {
      const r = await crm<{ empresa_id: string }>('POST', '/empresas', Object.fromEntries(Object.entries(nova ?? {}).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])))
      router.push(`/crm/empresas/${r.empresa_id}`)
    } catch (e) { setErro((e as Error).message) }
  }
  return <Page title="Empresas" subtitle="As empresas dos seus contatos (B2B), com pessoas, negócios e atividades de cada uma."
    actions={<button type="button" onClick={() => setNova({ nome: '' })} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Nova empresa</button>}>
    {nova ? <Card title="Nova empresa" className="mb-4"><form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" onSubmit={e => { e.preventDefault(); void criar() }}>
      {CAMPOS.map(([c, r]) => <label key={c} className="text-[13px] text-[#555]">{r}<input value={nova[c] ?? ''} onChange={e => setNova({ ...nova, [c]: e.target.value })} className={campoCls} /></label>)}
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4"><button type="submit" className="h-9 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white">Criar</button>
        <button type="button" onClick={() => { setNova(null); setErro(null) }} className="h-9 rounded-lg border border-[#e2e2e2] px-4 text-[13px]">Cancelar</button>
        {erro ? <p role="alert" className="text-[13px] text-[#a12b2b]">{erro}</p> : null}</div>
    </form></Card> : null}
    <input value={busca} onChange={e => { setBusca(e.target.value); setPagina(1) }} placeholder="Buscar por nome, site ou CNPJ" aria-label="Buscar empresas" className="mb-3 h-9 w-full rounded-lg border border-[#e2e2e2] bg-white px-3 text-[14px]" />
    <Card className="overflow-x-auto p-0">
      {!lista.dados ? <div className="p-6"><Notice>{lista.erro ?? "Carregando…"}</Notice></div> : !lista.dados.empresas.length ? <p className="p-6 text-[14px] text-[#777]">{busca ? 'Nenhuma empresa com essa busca.' : 'Nenhuma empresa ainda. Crie uma, ou informe a empresa ao cadastrar um contato.'}</p> :
        <table className="w-full text-left text-[14px]">
          <thead className="border-b border-[#ececec] text-[12px] uppercase tracking-wide text-[#888]"><tr><th className="px-4 py-2.5 font-medium">Empresa</th><th className="hidden px-4 py-2.5 font-medium md:table-cell">Setor</th>
            <th className="px-4 py-2.5 text-right font-medium">Contatos</th><th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Negócios abertos</th><th className="px-4 py-2.5 text-right font-medium">Em aberto</th></tr></thead>
          <tbody>{lista.dados.empresas.map(c => <tr key={c.id} className="border-b border-[#f3f3f3] last:border-0 hover:bg-[#fafafa]">
            <td className="px-4 py-2.5"><Link href={`/crm/empresas/${c.id}`} className="font-medium text-[#111] hover:underline">{c.nome}</Link><span className="ml-2 text-[12px] text-[#8e8e93]">{c.dominio ?? ''}</span></td>
            <td className="hidden px-4 py-2.5 text-[#555] md:table-cell">{c.setor ?? ''}</td><td className="px-4 py-2.5 text-right">{c.contatos}</td>
            <td className="hidden px-4 py-2.5 text-right sm:table-cell">{c.negocios_abertos}</td><td className="px-4 py-2.5 text-right font-medium">{dinheiro(c.valor_aberto)}</td></tr>)}</tbody>
        </table>}
    </Card>
    {lista.dados && (pagina > 1 || lista.dados.tem_mais) ? <div className="mt-3 flex items-center gap-2 text-[13px]"><button type="button" disabled={pagina === 1} onClick={() => setPagina(p => p - 1)} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 disabled:opacity-40">Anterior</button>
      <span className="text-[#636366]">Página {pagina} · {lista.dados.total} empresas</span><button type="button" disabled={!lista.dados.tem_mais} onClick={() => setPagina(p => p + 1)} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 disabled:opacity-40">Próxima</button></div> : null}
  </Page>
}

type FichaEmpresa = Empresa & { anotacoes?: string; campos_chaves: Record<string, unknown>
  pessoas: { id: string; nome: string; cargo?: string; telefone?: string; email?: string; ciclo: string }[]
  negocios: { id: string; titulo: string; etapa: string; situacao: string; valor?: number }[] }

export function EmpresaView({ id }: { id: string }) {
  const router = useRouter()
  const membros = useMembros()
  const { campos } = useCampos('empresa')
  const f = useCrm<FichaEmpresa>(`/empresas/${id}`)
  const atividades = useCrm<{ atividades: Atividade[] }>('/atividades', { empresa_id: id, situacao: 'todas', limite: 200 })
  const [editando, setEditando] = useState<Record<string, unknown> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const c = f.dados
  if (f.erro && !c) return <div className="p-6"><Notice tone="error">{f.erro}</Notice></div>
  if (!c) return <div className="p-6"><Notice>Carregando…</Notice></div>
  async function salvar() {
    try {
      const { campos_chaves, ...resto } = editando as Record<string, unknown> & { campos_chaves: Record<string, unknown> }
      const mudaram = Object.fromEntries([...new Set([...Object.keys(campos_chaves), ...Object.keys(c!.campos_chaves)])].filter(k => JSON.stringify(campos_chaves[k] ?? null) !== JSON.stringify(c!.campos_chaves[k] ?? null)).map(k => [k, campos_chaves[k] ?? null]))
      await crm('PATCH', `/empresas/${id}`, { ...Object.fromEntries(Object.entries(resto).map(([k, v]) => [k, v === '' ? null : v])), ...(Object.keys(mudaram).length ? { campos: mudaram } : {}) })
      setEditando(null); setMsg('Salvo.'); f.recarregar()
    } catch (e) { setMsg((e as Error).message) }
  }
  return <Page title={c.nome} subtitle={[c.setor, c.cidade && `${c.cidade}${c.uf ? `/${c.uf}` : ''}`, c.dominio].filter(Boolean).join(' · ')}
    actions={<div className="flex gap-2"><Link href="/crm/empresas" className="inline-flex h-9 items-center rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">← Empresas</Link>
      <button type="button" onClick={async () => { if (!window.confirm(`Excluir ${c.nome}? Contatos e negócios continuam, sem empresa.`)) return; try { await crm('DELETE', `/empresas/${id}`); router.push('/crm/empresas') } catch (e) { setMsg((e as Error).message) } }}
        className="h-9 rounded-lg border border-[#f0d4d4] bg-white px-3 text-[13px] text-[#a33]">Excluir</button></div>}>
    {msg ? <p role="status" className="mb-3 text-[13px] text-[#555]">{msg}</p> : null}
    <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Card title="Dados" className="h-fit">
        {editando ? <form className="grid gap-2 text-[13px]" onSubmit={e => { e.preventDefault(); void salvar() }}>
          {CAMPOS.map(([k, r]) => <label key={k} className="text-[#555]">{r}<input value={(editando[k] as string) ?? ''} onChange={e => setEditando({ ...editando, [k]: e.target.value })} className={campoCls} /></label>)}
          <label className="text-[#555]">Anotações<textarea value={(editando.anotacoes as string) ?? ''} onChange={e => setEditando({ ...editando, anotacoes: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[#e2e2e2] px-2.5 py-1.5" /></label>
          <EditorCampos campos={campos} valores={editando.campos_chaves as Record<string, unknown>} onChange={v => setEditando({ ...editando, campos_chaves: v })} />
          <div className="flex gap-2"><button type="submit" className="h-9 rounded-lg bg-[#111] px-4 font-medium text-white">Salvar</button><button type="button" onClick={() => setEditando(null)} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Cancelar</button></div>
        </form> : <>
          <dl className="grid grid-cols-[100px_minmax(0,1fr)] gap-y-1 text-[13px]">{CAMPOS.slice(1).map(([k, r]) => <div key={k} className="contents"><dt className="text-[#8e8e93]">{r}</dt><dd className="break-words">{(c as Record<string, unknown>)[k] as string || '—'}</dd></div>)}
            <dt className="text-[#8e8e93]">ERP</dt><dd>{c.cliente_erp_id ? `Cliente ${c.cliente_erp_id}` : <button type="button" className="text-[#2563eb] underline" onClick={async () => {
              const v = window.prompt('Número do cliente no ERP (vazio = cadastrar a empresa no ERP com o CNPJ dela):'); if (v === null) return
              try { await crm('POST', `/empresas/${id}/erp`, v.trim() ? { cliente_erp_id: Number(v.trim()) } : {}); f.recarregar() } catch (e) { setMsg((e as Error).message) }
            }}>Ligar ao ERP</button>}</dd></dl>
          {c.anotacoes ? <p className="mt-2 whitespace-pre-wrap text-[13px] text-[#444]">{c.anotacoes}</p> : null}
          <div className="mt-3 border-t border-[#f2f2f4] pt-3"><MostrarCampos campos={campos} valores={c.campos_chaves} /></div>
          <button type="button" onClick={() => setEditando({ ...Object.fromEntries(CAMPOS.map(([k]) => [k, (c as Record<string, unknown>)[k] ?? ''])), anotacoes: c.anotacoes ?? '', campos_chaves: { ...c.campos_chaves } })} className="mt-3 h-8 rounded-lg border border-[#e2e2e2] px-3 text-[13px]">Editar</button>
        </>}
      </Card>
      <div className="grid h-fit gap-4">
        <Card title={`Pessoas (${c.pessoas.length})`}>{c.pessoas.length ? <ul className="grid gap-1 text-[13px]">{c.pessoas.map(p => <li key={p.id}><Link href={`/crm/contatos/${p.id}`} className="font-medium hover:underline">{p.nome}</Link>
          <span className="text-[#8e8e93]">{[p.cargo, p.telefone, p.email].filter(Boolean).map(x => ` · ${x}`).join('')}</span></li>)}</ul> : <p className="text-[13px] text-[#8e8e93]">Ninguém ligado ainda. Informe a empresa na ficha do contato.</p>}</Card>
        <Card title={`Negócios (${c.negocios.length})`}>{c.negocios.length ? <ul className="grid gap-1 text-[13px]">{c.negocios.map(n => <li key={n.id} className="flex gap-2"><Link href={`/crm/negocios?negocio=${n.id}`} className="flex-1 hover:underline">{n.titulo}</Link>
          <span className="text-[#8e8e93]">{n.etapa}</span><b className="w-24 text-right font-medium">{n.valor !== undefined ? dinheiro(n.valor) : '—'}</b></li>)}</ul> : <p className="text-[13px] text-[#8e8e93]">Nenhum negócio.</p>}</Card>
        <Card title="Atividades"><div className="grid gap-3">
          <NovaAtividade ligacoes={{ empresa_id: id }} membros={membros} onCriada={atividades.recarregar} compacta />
          <ListaAtividades atividades={atividades.dados?.atividades ?? []} membros={membros} onMudou={atividades.recarregar} />
        </div></Card>
      </div>
    </div>
  </Page>
}
