'use client'
// Negócios pela API: o quadro do funil (arrastar entre etapas, ordem na etapa), filtros (responsável, busca, parados,
// sem próxima atividade), cartões com a próxima atividade e o aviso de parado, painel do negócio com produtos, campos,
// ERP, histórico e atividades; etapas com probabilidade, distribuição e dias para "parado"; e a aba Previsão.
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { Notice } from '@/products/plataforma/frontend/ui'
import { crm, dinheiro, ICONE_ATIVIDADE, useCrm, useMembros, type Membro } from '../api'
import { ListaAtividades, NovaAtividade, type Atividade } from '../contatos/Campos'
import { DetalhesNegocio, Previsao } from './NegocioExtras'

type Etapa = { id: string; nome: string; tipo: 'aberto' | 'ganho' | 'perdido'; probabilidade?: number; negocios: number; valor: number }
type Funil = { id: string; nome: string; distribuicao: string; time_id?: string; dias_parado: number; etapas: Etapa[] }
type Negocio = { id: string; titulo: string; etapa_id: string; situacao: string; valor?: number; previsao?: string; contato?: string; contato_id?: string; empresa?: string; empresa_id?: string
  responsavel_id?: string; posicao: number; anotacoes?: string; motivo_perda?: string; proxima_atividade?: { titulo: string; tipo: string; quando?: string; atrasada?: boolean }; parado_ha_dias?: number }
const COR = { aberto: '#2563eb', ganho: '#16a34a', perdido: '#a3a3a3' }
const input = 'mt-1 h-9 w-full rounded-lg border border-[#e2e2e2] px-2.5 text-[13px] text-[#111]'
const iniciais = (n: string) => n.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase()

export function NegociosView() {
  const params = useSearchParams(), router = useRouter(), pathname = usePathname()
  const aba = params.get('aba') === 'previsao' ? 'previsao' : 'funil'
  return <div className="flex h-[calc(100dvh-var(--app-header-h))] min-h-0 flex-col bg-[#fafafa]">
    <header className="flex items-center gap-3 border-b border-[#ececef] bg-white px-4 py-2.5">
      <h1 className="text-[17px] font-semibold">Negócios</h1>
      <div role="tablist" className="flex rounded-lg bg-[#f2f2f4] p-0.5 text-[13px]">
        {(['funil', 'previsao'] as const).map(t => <button key={t} type="button" role="tab" aria-selected={aba === t} onClick={() => router.replace(t === 'funil' ? pathname : `${pathname}?aba=${t}`)}
          className={`rounded-md px-3 py-1 ${aba === t ? 'bg-white font-medium shadow-sm' : 'text-[#636366]'}`}>{t === 'funil' ? 'Funil' : 'Previsão'}</button>)}
      </div>
      <Link href="/crm/atividades" className="ml-auto text-[13px] text-[#636366] underline">Atividades</Link>
    </header>
    {aba === 'funil' ? <Quadro inicial={params.get('negocio')} /> : <Previsao />}
  </div>
}

function Quadro({ inicial }: { inicial: string | null }) {
  const membros = useMembros()
  const funis = useCrm<{ funis: Funil[] }>('/funis')
  const [atual, setAtual] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<{ responsavel?: string; busca?: string; parados?: boolean; sem_proxima_atividade?: boolean }>({})
  const [busca, setBusca] = useState('')
  const [selecionado, setSelecionado] = useState<string | null>(inicial)
  const [arrastando, setArrastando] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [editandoEtapas, setEditandoEtapas] = useState(false)
  const [local, setLocal] = useState<Negocio[] | null>(null)
  useEffect(() => { const t = setTimeout(() => setFiltro(f => ({ ...f, busca: busca.trim() || undefined })), 300); return () => clearTimeout(t) }, [busca])
  // O negócio aberto por link (?negocio=) escolhe o funil dele.
  useEffect(() => {
    if (!funis.dados || atual || !inicial) return
    void crm<{ funil_id: string }>('GET', `/negocios/${inicial}`).then(n => setAtual(n.funil_id), () => setAtual(funis.dados!.funis[0]?.id ?? null))
  }, [funis.dados, atual, inicial])
  // Sem link: o primeiro funil (durante a renderização, sem efeito).
  const primeiro = funis.dados?.funis[0]?.id
  if (!inicial && !atual && primeiro) setAtual(primeiro)
  const consulta = useMemo(() => (atual ? { funil: atual, situacao: 'todos', ordenar: 'posicao', limite: 1000, ...filtro } : undefined), [atual, filtro])
  const lista = useCrm<{ negocios: Negocio[]; total: number }>(atual ? '/negocios' : null, consulta)
  // A cada lista carregada, a cópia local (que o arrastar altera na hora) recomeça dela.
  const [carregada, setCarregada] = useState<Negocio[] | undefined>(undefined)
  if (lista.dados && lista.dados.negocios !== carregada) { setCarregada(lista.dados.negocios); setLocal(lista.dados.negocios) }
  const funil = funis.dados?.funis.find(f => f.id === atual)
  const negocios = local ?? []
  const recarregar = () => { lista.recarregar(); funis.recarregar() }

  async function criarFunil() {
    const nome = window.prompt('Nome do funil:', funis.dados?.funis.length ? 'Novo funil' : 'Vendas')
    if (!nome?.trim()) return
    try { const r = await crm<{ funil_id: string }>('POST', '/funis', { nome: nome.trim() }); setAtual(r.funil_id); funis.recarregar() } catch (e) { setMsg((e as Error).message) }
  }
  async function mover(id: string, etapa: Etapa, antesDe?: string) {
    const coluna = negocios.filter(d => d.etapa_id === etapa.id && d.id !== id).sort((a, b) => a.posicao - b.posicao)
    const i = antesDe ? coluna.findIndex(d => d.id === antesDe) : -1
    const posicao = i < 0 ? (coluna.at(-1)?.posicao ?? 0) + 1 : i === 0 ? coluna[0].posicao - 1 : (coluna[i - 1].posicao + coluna[i].posicao) / 2
    const antes = negocios.find(d => d.id === id)
    let motivo: string | null | undefined
    if (etapa.tipo === 'perdido' && antes?.etapa_id !== etapa.id) { motivo = window.prompt('Por que foi perdido? (ex.: preço, concorrente, sem resposta)'); if (motivo === null) return }
    setLocal(ds => (ds ?? []).map(d => (d.id === id ? { ...d, etapa_id: etapa.id, posicao, situacao: etapa.tipo } : d)))
    try { await crm('PATCH', `/negocios/${id}`, { etapa: etapa.id, posicao, ...(motivo ? { motivo_perda: motivo } : {}) }); if (antes?.etapa_id !== etapa.id) recarregar() }
    catch (e) { setMsg((e as Error).message); recarregar() }
  }
  async function rapido(etapa: Etapa) {
    const titulo = window.prompt(`Novo negócio em "${etapa.nome}" — título:`)
    if (!titulo?.trim() || !funil) return
    try { const r = await crm<{ negocio_id: string }>('POST', '/negocios', { titulo: titulo.trim(), funil: funil.id, etapa: etapa.id }); setSelecionado(r.negocio_id); recarregar() } catch (e) { setMsg((e as Error).message) }
  }

  if (!funis.dados) return <div className="p-6"><Notice>{funis.erro ?? 'Carregando…'}</Notice></div>
  if (!funis.dados.funis.length) return <div className="mx-auto max-w-lg px-6 py-16 text-center">
    <h2 className="text-[20px] font-semibold">Seu funil de vendas</h2>
    <p className="mt-2 text-[14px] text-[#555]">Acompanhe cada negociação por etapa, com valor, produtos, previsão e as próximas atividades. Compras aprovadas das integrações movem o negócio para “Ganho” sozinhas.</p>
    <button type="button" onClick={() => void criarFunil()} className="mt-5 h-10 rounded-lg bg-[#111] px-5 text-[14px] font-medium text-white">Criar funil de vendas</button>
    {msg ? <p role="alert" className="mt-3 text-[13px] text-[#a12b2b]">{msg}</p> : null}
  </div>
  const abertos = negocios.filter(d => d.situacao === 'aberto')
  const ponderado = abertos.reduce((t, d) => t + (d.valor ?? 0) * ((funil?.etapas.find(e => e.id === d.etapa_id)?.probabilidade ?? 50) / 100), 0)
  return <div className="flex min-h-0 flex-1">
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
        <select value={atual ?? ''} onChange={e => { setAtual(e.target.value); setSelecionado(null) }} aria-label="Funil" className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2 font-medium">
          {funis.dados.funis.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</select>
        <span className="text-[#636366]">{abertos.length} em aberto · {dinheiro(abertos.reduce((t, d) => t + (d.valor ?? 0), 0))} · ponderado {dinheiro(ponderado)}</span>
        <span className="flex-1" />
        <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar" aria-label="Buscar negócios" className="h-8 w-36 rounded-lg border border-[#e2e2e2] bg-white px-2" />
        <select value={filtro.responsavel ?? ''} onChange={e => setFiltro({ ...filtro, responsavel: e.target.value || undefined })} aria-label="Responsável" className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-2"><option value="">Todos</option><option value="eu">Meus</option><option value="ninguem">Sem responsável</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <button type="button" aria-pressed={!!filtro.parados} onClick={() => setFiltro({ ...filtro, parados: !filtro.parados || undefined })} className={`h-8 rounded-lg border px-3 ${filtro.parados ? 'border-[#c2410c] bg-[#fff4ed] text-[#9a3412]' : 'border-[#e2e2e2] bg-white'}`}>Parados</button>
        <button type="button" aria-pressed={!!filtro.sem_proxima_atividade} onClick={() => setFiltro({ ...filtro, sem_proxima_atividade: !filtro.sem_proxima_atividade || undefined })} className={`h-8 rounded-lg border px-3 ${filtro.sem_proxima_atividade ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2] bg-white'}`}>Sem próxima atividade</button>
        <button type="button" onClick={() => setEditandoEtapas(true)} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3">Etapas</button>
        <button type="button" onClick={() => void criarFunil()} className="h-8 rounded-lg border border-[#e2e2e2] bg-white px-3">Novo funil</button>
      </div>
      {msg ? <p role="alert" className="mx-4 mb-2 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[13px] text-[#8a2b2b]">{msg}</p> : null}
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 pb-4">
        {funil?.etapas.map(etapa => {
          const cartoes = negocios.filter(d => d.etapa_id === etapa.id).sort((a, b) => a.posicao - b.posicao)
          return <section key={etapa.id} aria-label={etapa.nome} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (arrastando) void mover(arrastando, etapa); setArrastando(null) }}
            className="flex w-[272px] shrink-0 flex-col rounded-xl bg-[#f0f0f2]">
            <header className="flex items-center gap-2 px-3 pb-1.5 pt-2.5">
              <span className="size-2 rounded-full" style={{ background: COR[etapa.tipo] }} />
              <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{etapa.nome}</h2>
              {etapa.probabilidade !== undefined && etapa.tipo === 'aberto' ? <span className="text-[11px] text-[#8e8e93]">{etapa.probabilidade}%</span> : null}
              <span className="text-[12px] text-[#8e8e93]">{cartoes.length}</span>
            </header>
            <p className="px-3 pb-2 text-[12px] text-[#636366]">{dinheiro(cartoes.reduce((t, d) => t + (d.valor ?? 0), 0))}</p>
            <ol className="min-h-[40px] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
              {cartoes.map(d => <Cartao key={d.id} d={d} membros={membros} selecionado={selecionado === d.id} arrastando={arrastando === d.id}
                onClick={() => setSelecionado(d.id)} onDragStart={() => setArrastando(d.id)} onDragEnd={() => setArrastando(null)}
                onDrop={() => { if (arrastando && arrastando !== d.id) void mover(arrastando, etapa, d.id); setArrastando(null) }} />)}
            </ol>
            {etapa.tipo === 'aberto' ? <button type="button" onClick={() => void rapido(etapa)} className="mx-2 mb-2 rounded-lg py-1.5 text-left text-[12.5px] text-[#636366] hover:bg-black/[0.04]">+ Negócio</button> : null}
          </section>
        })}
      </div>
    </div>
    {selecionado && funil ? <Painel key={selecionado} id={selecionado} funil={funil} membros={membros} onFechar={() => setSelecionado(null)} onMudou={recarregar} /> : null}
    {editandoEtapas && funil ? <EditorEtapas funil={funil} onFechar={() => { setEditandoEtapas(false); recarregar() }} /> : null}
  </div>
}

function Cartao({ d, membros, selecionado, arrastando, onClick, onDragStart, onDragEnd, onDrop }: { d: Negocio; membros: Membro[]; selecionado: boolean; arrastando: boolean
  onClick: () => void; onDragStart: () => void; onDragEnd: () => void; onDrop: () => void }) {
  const dono = membros.find(m => m.id === d.responsavel_id)?.name
  const pa = d.proxima_atividade
  return <li draggable onDragStart={onDragStart} onDragEnd={onDragEnd} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); e.stopPropagation(); onDrop() }} onClick={onClick}
    className={`cursor-grab rounded-lg border bg-white p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.05)] active:cursor-grabbing ${selecionado ? 'border-[#111]' : 'border-[#e5e5ea]'} ${arrastando ? 'opacity-40' : ''}`}>
    <p className="text-[13px] font-medium leading-snug">{d.titulo}</p>
    {d.contato || d.empresa ? <p className="mt-0.5 truncate text-[12px] text-[#636366]">{[d.contato, d.empresa].filter(Boolean).join(' · ')}</p> : null}
    <p className="mt-1.5 flex items-center gap-2 text-[12px]">
      <span className="font-medium">{d.valor !== undefined ? dinheiro(d.valor) : '—'}</span>
      {d.previsao ? <span className="text-[#8e8e93]">{new Date(d.previsao + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</span> : null}
      {d.responsavel_id ? <span className="ml-auto grid size-5 place-items-center rounded-full bg-[#e9e7f5] text-[9px] font-semibold text-[#4b3f8f]" title={dono ?? 'Equipe'}>{iniciais(dono ?? '?')}</span> : null}
    </p>
    {d.situacao === 'aberto' ? <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[11.5px]">
      {pa ? <span className={`rounded px-1.5 py-0.5 ${pa.atrasada ? 'bg-[#fdecec] text-[#a33]' : 'bg-[#eef4ff] text-[#1d3f75]'}`} title={pa.titulo}>{ICONE_ATIVIDADE[pa.tipo] ?? '•'} {pa.quando ? new Date(pa.quando).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : 'sem data'}</span>
        : <span className="rounded bg-[#fff7e6] px-1.5 py-0.5 text-[#8a5a00]">sem próxima atividade</span>}
      {d.parado_ha_dias ? <span className="rounded bg-[#fff4ed] px-1.5 py-0.5 text-[#9a3412]">parado há {d.parado_ha_dias} d</span> : null}
    </p> : null}
  </li>
}

function Painel({ id, funil, membros, onFechar, onMudou }: { id: string; funil: Funil; membros: Membro[]; onFechar: () => void; onMudou: () => void }) {
  const n = useCrm<Negocio & { etapa_id: string; contato_id?: string }>(`/negocios/${id}`)
  const atividades = useCrm<{ atividades: Atividade[] }>('/atividades', { negocio_id: id, situacao: 'todas', limite: 100 })
  const motivos = useCrm<{ motivos: { nome: string }[] }>('/motivos-perda')
  const [form, setForm] = useState<Record<string, string> | null>(null)
  const [contato, setContato] = useState<{ id: string; nome: string } | null | undefined>(undefined)
  const [busca, setBusca] = useState(''), [achados, setAchados] = useState<{ id: string; nome: string }[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const d = n.dados
  if (d && !form) { setForm({ titulo: d.titulo, valor: d.valor === undefined ? '' : String(d.valor), previsao: d.previsao ?? '', etapa: d.etapa_id, responsavel: d.responsavel_id ?? '', anotacoes: d.anotacoes ?? '', motivo_perda: d.motivo_perda ?? '' }); setContato(d.contato_id ? { id: d.contato_id, nome: d.contato ?? '' } : null) }
  useEffect(() => {
    if (busca.trim().length < 2) return
    const t = setTimeout(() => void crm<{ contatos: { id: string; nome: string }[] }>('GET', '/contatos', { busca: busca.trim(), limite: 8 }).then(r => setAchados(r.contatos), () => undefined), 250)
    return () => clearTimeout(t)
  }, [busca])
  if (!d || !form) return <aside className="w-[360px] shrink-0 border-l border-[#ececef] bg-white p-4"><Notice>{n.erro ?? 'Carregando…'}</Notice></aside>
  const tipoEtapa = funil.etapas.find(e => e.id === form.etapa)?.tipo
  async function salvar() {
    const valor = form!.valor.trim() ? Number(form!.valor.replace(/\./g, '').replace(',', '.')) : null
    if (valor !== null && !(valor >= 0)) return setMsg('Valor inválido.')
    try {
      await crm('PATCH', `/negocios/${id}`, { titulo: form!.titulo.trim() || d!.titulo, valor, previsao: form!.previsao || null, etapa: form!.etapa, responsavel: form!.responsavel || 'ninguem',
        anotacoes: form!.anotacoes.trim() || null, contato_id: contato?.id ?? null, ...(tipoEtapa === 'perdido' ? { motivo_perda: form!.motivo_perda.trim() || null } : {}) })
      setMsg('Salvo.'); n.recarregar(); onMudou()
    } catch (e) { setMsg((e as Error).message) }
  }
  return <aside aria-label="Negócio" className="flex w-[360px] shrink-0 flex-col overflow-y-auto border-l border-[#ececef] bg-white p-4 text-[13px]">
    <div className="mb-3 flex items-center"><b className="flex-1">Negócio</b><button type="button" onClick={onFechar} aria-label="Fechar" className="text-[#8e8e93]">✕</button></div>
    <label className="text-[#555]">Título<input value={form.titulo} onChange={e => setForm({ ...form, titulo: e.target.value })} className={input} /></label>
    <div className="mt-2 grid grid-cols-2 gap-2">
      <label className="text-[#555]">Valor (R$)<input value={form.valor} onChange={e => setForm({ ...form, valor: e.target.value })} inputMode="decimal" className={input} /></label>
      <label className="text-[#555]">Previsão<input type="date" value={form.previsao} onChange={e => setForm({ ...form, previsao: e.target.value })} className={input} /></label>
    </div>
    <label className="mt-2 text-[#555]">Etapa<select value={form.etapa} onChange={e => setForm({ ...form, etapa: e.target.value })} className={input}>{funil.etapas.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
    {tipoEtapa === 'perdido' ? <label className="mt-2 text-[#555]">Motivo da perda<input value={form.motivo_perda} onChange={e => setForm({ ...form, motivo_perda: e.target.value })} list="motivos-perda" className={input} />
      <datalist id="motivos-perda">{motivos.dados?.motivos.map(m => <option key={m.nome} value={m.nome} />)}</datalist></label> : null}
    <label className="mt-2 text-[#555]">Responsável<select value={form.responsavel} onChange={e => setForm({ ...form, responsavel: e.target.value })} className={input}><option value="">Ninguém</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      {form.responsavel && !membros.some(m => m.id === form.responsavel) ? <option value={form.responsavel}>Equipe</option> : null}</select></label>
    <div className="mt-2 text-[#555]">Contato
      {contato ? <p className="mt-1 flex items-center gap-2 rounded-lg border border-[#e5e5ea] px-2.5 py-1.5 text-[#111]"><Link href={`/crm/contatos/${contato.id}`} className="flex-1 truncate underline">{contato.nome}</Link>
        <button type="button" onClick={() => setContato(null)} className="text-[#a33]" aria-label="Tirar contato">✕</button></p> : <>
        <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar contato" aria-label="Buscar contato" className={input} />
        {busca.trim().length >= 2 ? <ul className="mt-1 rounded-lg border border-[#e5e5ea]">{achados.map(f => <li key={f.id}><button type="button" onClick={() => { setContato(f); setBusca('') }} className="block w-full px-2.5 py-1.5 text-left hover:bg-[#f2f2f4]">{f.nome}</button></li>)}
          {!achados.length ? <li className="px-2.5 py-1.5 text-[#8e8e93]">Nenhum contato</li> : null}</ul> : null}</>}
    </div>
    <label className="mt-2 text-[#555]">Anotações<textarea value={form.anotacoes} onChange={e => setForm({ ...form, anotacoes: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[#e2e2e2] px-2.5 py-1.5 text-[13px] text-[#111]" /></label>
    <div className="mt-3 flex gap-2">
      <button type="button" onClick={() => void salvar()} className="h-9 rounded-lg bg-[#111] px-4 font-medium text-white">Salvar</button>
      <button type="button" onClick={async () => { if (!window.confirm('Excluir este negócio?')) return; try { await crm('DELETE', `/negocios/${id}`); onFechar(); onMudou() } catch (e) { setMsg((e as Error).message) } }} className="ml-auto text-[#a33] underline">Excluir</button>
    </div>
    {msg ? <p role="status" className="mt-2 text-[12.5px] text-[#555]">{msg}</p> : null}
    <div className="mt-5 border-t border-[#f2f2f4] pt-3"><p className="mb-2 font-semibold">Atividades</p>
      <NovaAtividade ligacoes={{ negocio_id: id, contato_id: contato?.id }} membros={membros} onCriada={() => { atividades.recarregar(); onMudou() }} compacta />
      <div className="mt-2"><ListaAtividades atividades={atividades.dados?.atividades ?? []} membros={membros} onMudou={() => { atividades.recarregar(); onMudou() }} mostrarLigacoes={false} /></div>
    </div>
    <DetalhesNegocio id={id} onChanged={() => { n.recarregar(); onMudou() }} />
  </aside>
}

function EditorEtapas({ funil, onFechar }: { funil: Funil; onFechar: () => void }) {
  const times = useCrm<{ times: { id: string; nome: string; pessoas: number }[] }>('/times')
  const [lista, setLista] = useState(funil.etapas.map(e => ({ id: e.id as string | undefined, nome: e.nome, tipo: e.tipo, probabilidade: e.probabilidade ?? null as number | null })))
  const [dist, setDist] = useState({ modo: funil.distribuicao, time: funil.time_id ?? '', dias: funil.dias_parado })
  const [msg, setMsg] = useState<string | null>(null)
  const trocar = (i: number, j: number) => setLista(l => { const c = [...l]; [c[i], c[j]] = [c[j], c[i]]; return c })
  async function salvar() {
    if (dist.modo === 'rodizio' && !dist.time) return setMsg('Escolha o time do rodízio.')
    try {
      await crm('PATCH', `/funis/${funil.id}`, { distribuicao: dist.modo, time_id: dist.time || null, dias_parado: dist.dias,
        etapas: lista.map(e => ({ ...(e.id ? { id: e.id } : {}), nome: e.nome.trim() || 'Etapa', tipo: e.tipo, probabilidade: e.probabilidade })) })
      onFechar()
    } catch (e) { setMsg((e as Error).message) }
  }
  return <div role="dialog" aria-modal="true" aria-label="Etapas do funil" className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
    <div className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-[13px] shadow-xl">
      <h2 className="mb-3 text-[16px] font-semibold">Etapas de {funil.nome}</h2>
      <ul className="grid gap-1.5">{lista.map((s, i) => <li key={s.id ?? `n${i}`} className="flex items-center gap-1.5">
        <input value={s.nome} onChange={e => setLista(l => l.map((x, j) => (j === i ? { ...x, nome: e.target.value } : x)))} aria-label="Nome da etapa" className="h-8 min-w-0 flex-1 rounded-md border border-[#e2e2e2] px-2" />
        <select value={s.tipo} onChange={e => setLista(l => l.map((x, j) => (j === i ? { ...x, tipo: e.target.value as Etapa['tipo'] } : x)))} aria-label="Tipo" className="h-8 rounded-md border border-[#e2e2e2] px-1"><option value="aberto">Aberto</option><option value="ganho">Ganho</option><option value="perdido">Perdido</option></select>
        <input type="number" min={0} max={100} value={s.probabilidade ?? ''} placeholder="%" title="Chance de fechar (%)" aria-label="Probabilidade (%)" onChange={e => setLista(l => l.map((x, j) => (j === i ? { ...x, probabilidade: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) } : x)))} className="h-8 w-14 rounded-md border border-[#e2e2e2] px-1" />
        <button type="button" disabled={i === 0} onClick={() => trocar(i, i - 1)} aria-label="Subir" className="px-1 disabled:opacity-30">↑</button>
        <button type="button" disabled={i === lista.length - 1} onClick={() => trocar(i, i + 1)} aria-label="Descer" className="px-1 disabled:opacity-30">↓</button>
        <button type="button" aria-label="Tirar etapa" onClick={() => setLista(l => l.filter((_, j) => j !== i))} className="px-1 text-[#a33]">✕</button>
      </li>)}</ul>
      <button type="button" onClick={() => setLista(l => [...l, { id: undefined, nome: 'Nova etapa', tipo: 'aberto', probabilidade: null }])} className="mt-2 text-[#2563eb] underline">+ etapa</button>
      <p className="mt-1 text-[12px] text-[#8e8e93]">% = chance de fechar, usada na previsão. Etapas com negócios só saem depois de mover os negócios.</p>
      <label className="mt-3 flex items-center gap-2">Parado depois de <input type="number" min={1} max={365} value={dist.dias} onChange={e => setDist({ ...dist, dias: Math.max(1, Number(e.target.value) || 14) })} aria-label="Dias para parado" className="h-8 w-16 rounded-md border border-[#e2e2e2] px-1" /> dias sem atividade</label>
      <fieldset className="mt-3 border-t border-[#f2f2f4] pt-3"><legend className="font-semibold">Negócios novos sem responsável</legend>
        <label className="mt-1 flex items-center gap-2"><input type="radio" checked={dist.modo === 'manual'} onChange={() => setDist({ ...dist, modo: 'manual' })} /> Ficam sem responsável (ou com quem criou)</label>
        <label className="mt-1 flex flex-wrap items-center gap-2"><input type="radio" checked={dist.modo === 'rodizio'} onChange={() => setDist({ ...dist, modo: 'rodizio' })} /> Rodízio entre os disponíveis do time
          <select value={dist.time} onChange={e => setDist({ ...dist, modo: 'rodizio', time: e.target.value })} aria-label="Time" className="h-8 rounded-md border border-[#e2e2e2] px-1"><option value="">Escolha o time</option>{times.dados?.times.map(t => <option key={t.id} value={t.id}>{t.nome} ({t.pessoas})</option>)}</select></label>
      </fieldset>
      {msg ? <p role="alert" className="mt-2 text-[#a12b2b]">{msg}</p> : null}
      <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={onFechar} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Cancelar</button><button type="button" onClick={() => void salvar()} className="h-9 rounded-lg bg-[#111] px-4 font-medium text-white">Salvar</button></div>
    </div>
  </div>
}
