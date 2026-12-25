'use client'
// Lista de contatos do CRM pela API: paginada e filtrada no servidor (busca, etiqueta, empresa, fase, responsável,
// pontuação, segmento, canal e campo personalizado), visões salvas, seleção com ações em massa, novo contato,
// importar e exportar CSV e os possíveis duplicados.
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { Notice, Page } from '@/products/plataforma/frontend/ui'
import { formatPhone, parseContactsCsv } from '../data'
import { CICLO_ROTULO, crm, data, useCampos, useCrm, useMembros } from '../api'
import { Duplicados } from './Duplicados'

type Contato = { id: string; nome: string; telefone?: string; email?: string; cargo?: string; empresa?: string; empresa_id?: string; responsavel_id?: string; ciclo: string; pontuacao: number
  origem?: string; etiquetas?: string[]; canais?: string[]; ultima_conversa_em?: string; criado_em: string }
type Filtros = { busca?: string; etiqueta?: string; ciclo?: string; responsavel?: string; pontuacao_minima?: number; segmento_id?: string; canal?: string; campo?: string; campo_valor?: string; ordenar?: string }
const sel = 'h-9 rounded-lg border border-[#e2e2e2] bg-white px-2 text-[13px]'
const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function ContatosView() {
  const router = useRouter(), params = useSearchParams()
  const membros = useMembros()
  const { campos } = useCampos('contato')
  const etiquetas = useCrm<{ etiquetas: { id: string; nome: string; cor: string }[] }>('/etiquetas')
  const segmentos = useCrm<{ segmentos: { id: string; nome: string }[] }>('/segmentos')
  const visoes = useCrm<{ visoes: { id: string; nome: string; filtros: Filtros; compartilhada: boolean; sua: boolean }[] }>('/visoes', { entidade: 'contatos' })
  const [filtros, setFiltros] = useState<Filtros>(() => (params.get('segmento') ? { segmento_id: params.get('segmento')! } : {}))
  const [busca, setBusca] = useState('')
  const [pagina, setPagina] = useState(1)
  const [marcados, setMarcados] = useState<Set<string>>(new Set())
  const [todosDoFiltro, setTodosDoFiltro] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [dup, setDup] = useState(false)
  const [novo, setNovo] = useState<{ nome: string; telefone: string; email: string; empresa: string } | null>(null)
  useEffect(() => { const t = setTimeout(() => { setFiltros(f => ({ ...f, busca: busca.trim() || undefined })); setPagina(1) }, 300); return () => clearTimeout(t) }, [busca])
  const consulta = useMemo(() => ({ ...filtros, limite: 50, pagina }), [filtros, pagina])
  const lista = useCrm<{ contatos: Contato[]; total: number; tem_mais: boolean }>('/contatos', consulta)
  const mudar = (f: Partial<Filtros>) => { setFiltros(x => ({ ...x, ...f })); setPagina(1); setMarcados(new Set()); setTodosDoFiltro(false) }
  const nomeDe = (id?: string) => (id ? membros.find(m => m.id === id)?.name ?? 'Equipe' : '—')
  const rows = lista.dados?.contatos ?? []
  const filtroAtivo = Object.entries(filtros).some(([k, v]) => k !== 'ordenar' && v !== undefined && v !== '')

  async function emMassa(acao: string, valor?: string) {
    const alvo = todosDoFiltro ? { filtro: Object.fromEntries(Object.entries(filtros).filter(([k, v]) => k !== 'ordenar' && v !== undefined && v !== '')) } : { ids: [...marcados] }
    const quantos = todosDoFiltro ? lista.dados?.total ?? 0 : marcados.size
    if (acao === 'excluir' && !window.confirm(`Excluir ${quantos} contato(s) com conversas, negócios e atividades? Não dá para desfazer.`)) return
    try { const r = await crm<{ contatos: number }>('POST', '/contatos/em-massa', { ...alvo, acao, valor }); setMsg(`${r.contatos} contato(s) atualizado(s).`); setMarcados(new Set()); setTodosDoFiltro(false); lista.recarregar(); if (acao === 'etiquetar') etiquetas.recarregar() }
    catch (e) { setMsg((e as Error).message) }
  }
  async function importar(file: File) {
    const { ok, skipped } = parseContactsCsv(await file.text())
    let criados = 0, atualizados = 0
    try {
      for (let i = 0; i < ok.length; i += 500) {
        const r = await crm<{ criados: number; atualizados: number }>('POST', '/contatos/importar', { contatos: ok.slice(i, i + 500).map(c => ({ nome: c.name, ...(c.phone ? { telefone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), origem: 'Importação' })) })
        criados += r.criados; atualizados += r.atualizados
      }
      setMsg(`${criados} criado(s), ${atualizados} atualizado(s)${skipped ? `, ${skipped} linha(s) sem nome ou contato ignorada(s)` : ''}.`); lista.recarregar()
    } catch (e) { setMsg(`A importação parou: ${(e as Error).message}`) }
  }
  async function exportar() {
    const linhas = [['nome', 'telefone', 'email', 'empresa', 'cargo', 'fase', 'pontuacao', 'origem', 'etiquetas'].join(';')]
    for (let p = 1; p <= 50; p++) {
      const r = await crm<{ contatos: Contato[]; tem_mais: boolean }>('GET', '/contatos', { ...filtros, limite: 200, pagina: p })
      for (const c of r.contatos) linhas.push([c.nome, c.telefone ?? '', c.email ?? '', c.empresa ?? '', c.cargo ?? '', CICLO_ROTULO[c.ciclo], String(c.pontuacao), c.origem ?? '', (c.etiquetas ?? []).join(', ')].map(cell).join(';'))
      if (!r.tem_mais) break
    }
    const url = URL.createObjectURL(new Blob(['﻿' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'contatos.csv'; a.click(); URL.revokeObjectURL(url)
  }
  async function salvarVisao() {
    const nome = window.prompt('Nome da visão (ex.: Leads quentes de SP):')
    if (!nome?.trim()) return
    const compartilhada = window.confirm('Mostrar esta visão para toda a equipe? (OK = sim, Cancelar = só para você)')
    try { await crm('PUT', '/visoes', { entidade: 'contatos', nome: nome.trim(), filtros, compartilhada }); visoes.recarregar(); setMsg('Visão salva.') } catch (e) { setMsg((e as Error).message) }
  }

  return <Page title="Contatos" subtitle="Quem já falou com a empresa em qualquer canal, e quem você cadastrou, importou ou captou por formulário."
    actions={<div className="flex flex-wrap gap-2">
      <label className="inline-flex h-9 cursor-pointer items-center rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Importar CSV
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importar(f) }} /></label>
      <button type="button" onClick={() => void exportar()} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Exportar CSV</button>
      <button type="button" onClick={() => setDup(d => !d)} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Possíveis duplicados</button>
      <button type="button" onClick={() => setNovo({ nome: '', telefone: '', email: '', empresa: '' })} className="h-9 rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Novo contato</button>
    </div>}>
    {msg ? <div role="status" className="mb-3 rounded-xl border border-[#ececec] bg-white px-4 py-2.5 text-[13.5px]">{msg}</div> : null}
    {dup ? <Duplicados onFechar={() => setDup(false)} onMesclou={lista.recarregar} /> : null}
    {novo ? <form className="mb-3 grid gap-2 rounded-xl border border-[#ececef] bg-white p-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto]" onSubmit={async e => {
      e.preventDefault()
      try { const r = await crm<{ contato_id: string }>('POST', '/contatos', Object.fromEntries(Object.entries(novo).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]))); router.push(`/crm/contatos/${r.contato_id}`) }
      catch (x) { setMsg((x as Error).message) }
    }}>
      {(['nome', 'telefone', 'email', 'empresa'] as const).map(k => <input key={k} value={novo[k]} onChange={e => setNovo({ ...novo, [k]: e.target.value })} placeholder={{ nome: 'Nome', telefone: 'Telefone', email: 'E-mail', empresa: 'Empresa' }[k]} aria-label={k} className={`${sel} min-w-0`} />)}
      <div className="flex gap-2"><button type="submit" className="h-9 rounded-lg bg-[#111] px-3 text-[13px] text-white">Criar</button><button type="button" onClick={() => setNovo(null)} className="h-9 rounded-lg border border-[#e2e2e2] px-3 text-[13px]">Cancelar</button></div>
    </form> : null}
    <div className="mb-2 flex flex-wrap gap-2">
      <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nome, telefone ou e-mail" aria-label="Buscar contatos" className="h-9 min-w-[200px] flex-1 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[14px]" />
      <select value="" onChange={e => { const v = visoes.dados?.visoes.find(x => x.id === e.target.value); if (v) { setFiltros(v.filtros); setBusca(v.filtros.busca ?? ''); setPagina(1) } }} aria-label="Visões salvas" className={sel}>
        <option value="">Visões salvas…</option>{visoes.dados?.visoes.map(v => <option key={v.id} value={v.id}>{v.nome}{v.compartilhada ? ' (equipe)' : ''}</option>)}</select>
      {filtroAtivo ? <button type="button" onClick={() => void salvarVisao()} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Salvar visão</button> : null}
    </div>
    <div className="mb-3 flex flex-wrap gap-2">
      <select value={filtros.etiqueta ?? ''} onChange={e => mudar({ etiqueta: e.target.value || undefined })} aria-label="Etiqueta" className={sel}><option value="">Etiqueta</option>{etiquetas.dados?.etiquetas.map(t => <option key={t.id} value={t.nome}>{t.nome}</option>)}</select>
      <select value={filtros.ciclo ?? ''} onChange={e => mudar({ ciclo: e.target.value || undefined })} aria-label="Fase" className={sel}><option value="">Fase</option>{Object.entries(CICLO_ROTULO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <select value={filtros.responsavel ?? ''} onChange={e => mudar({ responsavel: e.target.value || undefined })} aria-label="Responsável" className={sel}><option value="">Responsável</option><option value="eu">Meus</option><option value="ninguem">Sem responsável</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      <select value={filtros.segmento_id ?? ''} onChange={e => mudar({ segmento_id: e.target.value || undefined })} aria-label="Segmento" className={sel}><option value="">Segmento</option>{segmentos.dados?.segmentos.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
      <select value={filtros.canal ?? ''} onChange={e => mudar({ canal: e.target.value || undefined })} aria-label="Canal" className={sel}><option value="">Canal</option><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="messenger">Messenger</option></select>
      <select value={filtros.pontuacao_minima ?? ''} onChange={e => mudar({ pontuacao_minima: e.target.value ? Number(e.target.value) : undefined })} aria-label="Pontuação mínima" className={sel}><option value="">Pontuação</option>{[10, 30, 50, 100].map(n => <option key={n} value={n}>★ {n}+</option>)}</select>
      {campos.length ? <span className="flex gap-1"><select value={filtros.campo ?? ''} onChange={e => mudar({ campo: e.target.value || undefined, campo_valor: undefined })} aria-label="Campo personalizado" className={sel}><option value="">Campo</option>{campos.map(c => <option key={c.chave} value={c.chave}>{c.nome}</option>)}</select>
        {filtros.campo ? <input value={filtros.campo_valor ?? ''} onChange={e => mudar({ campo_valor: e.target.value || undefined })} placeholder="contém…" aria-label="Valor do campo" className={`${sel} w-28`} /> : null}</span> : null}
      <select value={filtros.ordenar ?? 'recentes'} onChange={e => mudar({ ordenar: e.target.value })} aria-label="Ordenar" className={`${sel} ml-auto`}><option value="recentes">Mais recentes</option><option value="nome">Nome</option><option value="pontuacao">Pontuação</option><option value="ultima_conversa">Última conversa</option></select>
      {filtroAtivo ? <button type="button" onClick={() => { setFiltros({}); setBusca(''); setPagina(1) }} className="h-9 px-2 text-[13px] text-[#636366] underline">Limpar</button> : null}
    </div>
    {marcados.size || todosDoFiltro ? <div className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-[#111] px-3 py-2 text-[13px] text-white">
      <b>{todosDoFiltro ? `Todos os ${lista.dados?.total ?? 0} do filtro` : `${marcados.size} selecionado(s)`}</b>
      {!todosDoFiltro && marcados.size === rows.length && (lista.dados?.total ?? 0) > rows.length ? <button type="button" onClick={() => setTodosDoFiltro(true)} className="underline">Selecionar todos os {lista.dados?.total}</button> : null}
      <span className="flex-1" />
      <button type="button" onClick={() => { const v = window.prompt('Etiqueta a colocar:'); if (v?.trim()) void emMassa('etiquetar', v.trim()) }} className="rounded-md bg-white/15 px-2.5 py-1">Etiquetar</button>
      <select value="" onChange={e => { if (e.target.value) void emMassa('atribuir', e.target.value) }} aria-label="Definir responsável" className="h-7 rounded-md bg-white/15 px-1.5 text-white"><option value="" className="text-black">Responsável…</option><option value="eu" className="text-black">Eu</option><option value="ninguem" className="text-black">Ninguém</option>{membros.map(m => <option key={m.id} value={m.id} className="text-black">{m.name}</option>)}</select>
      <select value="" onChange={e => { if (e.target.value) void emMassa('fase', e.target.value) }} aria-label="Mudar fase" className="h-7 rounded-md bg-white/15 px-1.5 text-white"><option value="" className="text-black">Fase…</option>{Object.entries(CICLO_ROTULO).map(([k, v]) => <option key={k} value={k} className="text-black">{v}</option>)}</select>
      <button type="button" onClick={() => void emMassa('excluir')} className="rounded-md bg-[#a33] px-2.5 py-1">Excluir</button>
      <button type="button" onClick={() => { setMarcados(new Set()); setTodosDoFiltro(false) }} aria-label="Limpar seleção" className="px-1">✕</button>
    </div> : null}
    <div className="overflow-x-auto rounded-xl border border-[#ececec] bg-white">
      {!lista.dados ? <div className="p-6"><Notice>{lista.erro ?? 'Carregando…'}</Notice></div> : !rows.length ? <p className="p-6 text-[14px] text-[#777]">{filtroAtivo ? 'Nenhum contato com esse filtro.' : 'Nenhum contato ainda. Eles aparecem quando alguém escreve num canal, ou importe uma lista.'}</p> :
        <table className="w-full text-left text-[14px]">
          <thead className="border-b border-[#ececec] text-[12px] uppercase tracking-wide text-[#888]"><tr>
            <th className="w-10 px-3 py-2.5"><input type="checkbox" aria-label="Selecionar a página" checked={rows.length > 0 && rows.every(r => marcados.has(r.id))} onChange={e => { setTodosDoFiltro(false); setMarcados(e.target.checked ? new Set(rows.map(r => r.id)) : new Set()) }} /></th>
            <th className="px-3 py-2.5 font-medium">Nome</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Empresa</th><th className="px-3 py-2.5 font-medium">Telefone</th>
            <th className="hidden px-3 py-2.5 font-medium lg:table-cell">E-mail</th><th className="hidden px-3 py-2.5 font-medium sm:table-cell">Fase</th><th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">★</th>
            <th className="hidden px-3 py-2.5 font-medium xl:table-cell">Responsável</th><th className="hidden px-3 py-2.5 font-medium xl:table-cell">Etiquetas</th></tr></thead>
          <tbody>{rows.map(c => <tr key={c.id} className={`border-b border-[#f3f3f3] last:border-0 hover:bg-[#fafafa] ${marcados.has(c.id) ? 'bg-[#f3f6ff]' : ''}`}>
            <td className="px-3 py-2"><input type="checkbox" aria-label={`Selecionar ${c.nome}`} checked={todosDoFiltro || marcados.has(c.id)} onChange={e => { setTodosDoFiltro(false); const n = new Set(marcados); if (e.target.checked) n.add(c.id); else n.delete(c.id); setMarcados(n) }} /></td>
            <td className="px-3 py-2"><Link href={`/crm/contatos/${c.id}`} className="font-medium text-[#111] hover:underline">{c.nome}</Link><span className="ml-2 text-[11px] text-[#8e8e93]">{c.canais?.join(' · ')}</span>{c.cargo ? <span className="block text-[12px] text-[#8e8e93]">{c.cargo}</span> : null}</td>
            <td className="hidden px-3 py-2 md:table-cell">{c.empresa_id ? <Link href={`/crm/empresas/${c.empresa_id}`} className="text-[#444] hover:underline">{c.empresa}</Link> : null}</td>
            <td className="whitespace-nowrap px-3 py-2 text-[#444]">{formatPhone(c.telefone ?? null)}</td>
            <td className="hidden px-3 py-2 text-[#444] lg:table-cell">{c.email}</td>
            <td className="hidden px-3 py-2 sm:table-cell"><span className="rounded-full bg-[#f2f2f4] px-2 py-0.5 text-[12px]">{CICLO_ROTULO[c.ciclo]}</span></td>
            <td className="hidden px-3 py-2 text-right text-[13px] sm:table-cell">{c.pontuacao}</td>
            <td className="hidden px-3 py-2 text-[13px] text-[#555] xl:table-cell">{nomeDe(c.responsavel_id)}</td>
            <td className="hidden px-3 py-2 xl:table-cell">{c.etiquetas?.map(t => { const cor = etiquetas.dados?.etiquetas.find(x => x.nome === t)?.cor ?? '#6b7280'; return <span key={t} className="mr-1 inline-block rounded-full px-2 py-0.5 text-[11px] text-white" style={{ background: cor }}>{t}</span> })}</td>
          </tr>)}</tbody>
        </table>}
    </div>
    {lista.dados && lista.dados.total ? <div className="mt-3 flex items-center gap-2 text-[13px]">
      <button type="button" disabled={pagina === 1} onClick={() => setPagina(p => p - 1)} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 disabled:opacity-40">Anterior</button>
      <span className="text-[#636366]">{(pagina - 1) * 50 + 1}–{(pagina - 1) * 50 + rows.length} de {lista.dados.total.toLocaleString('pt-BR')}</span>
      <button type="button" disabled={!lista.dados.tem_mais} onClick={() => setPagina(p => p + 1)} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 disabled:opacity-40">Próxima</button>
      <span className="ml-auto text-[12px] text-[#8e8e93]">Atualizado {data(new Date().toISOString())}</span>
    </div> : null}
  </Page>
}
