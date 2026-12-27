'use client'
// Ficha do contato: dados, empresa, campos personalizados, etiquetas, ERP, linha do tempo com tudo o que aconteceu,
// negócios e atividades. Tudo pela API v1 do CRM.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Card, Notice } from '@/products/plataforma/frontend/ui'
import { CICLO_ROTULO, crm, data, dataHora, dinheiro, useCampos, useCrm, useMembros } from '../api'
import { campoCls, EditorCampos, ListaAtividades, MostrarCampos, NovaAtividade, type Atividade } from './Campos'

type Ficha = { id: string; nome: string; telefone?: string; email?: string; cargo?: string; empresa?: string; empresa_id?: string; responsavel_id?: string; ciclo: string; pontuacao: number; origem?: string
  etiquetas?: string[]; canais?: string[]; criado_em: string; foto?: string; campos_chaves: Record<string, unknown>; cliente_erp_id?: number
  conversas: { id: string; canal: string; situacao: string; ultima_mensagem?: string; ultima_em: string; pode_responder: boolean }[]
  negocios: { id: string; titulo: string; funil: string; etapa: string; situacao: string; valor?: number; previsao?: string }[]
  compras: { quantidade: number; total_gasto: number; ultima_em?: string }; avaliacoes?: { quantidade: number; media: number } }
type Evento = { tipo: string; em: string; titulo: string; detalhe?: string; referencia_id?: string; por_id?: string }
const COR_EVENTO: Record<string, string> = { mensagem: '#2563eb', nota: '#a16207', negocio: '#7c3aed', atividade: '#0f766e', compra: '#16a34a', avaliacao: '#db2777', contato: '#6b7280' }
const NOME_EVENTO: Record<string, string> = { mensagem: 'Mensagens', nota: 'Notas', negocio: 'Negócios', atividade: 'Atividades', compra: 'Compras', avaliacao: 'Avaliações', contato: 'Contato' }

export function ContatoView({ id }: { id: string }) {
  const router = useRouter()
  const membros = useMembros()
  const { campos } = useCampos('contato')
  const ficha = useCrm<Ficha>(`/contatos/${id}`)
  const atividades = useCrm<{ atividades: Atividade[] }>('/atividades', { contato_id: id, situacao: 'todas', limite: 200 })
  const [aba, setAba] = useState<'linha' | 'negocios' | 'atividades'>('linha')
  const [editando, setEditando] = useState<Record<string, unknown> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [mesclar, setMesclar] = useState(false)
  const k = ficha.dados

  async function salvar() {
    if (!editando) return
    try {
      const { campos_chaves, ...resto } = editando as Record<string, unknown> & { campos_chaves: Record<string, unknown> }
      const camposMudaram = Object.fromEntries([...new Set([...Object.keys(campos_chaves), ...Object.keys(k!.campos_chaves)])].filter(c => JSON.stringify(campos_chaves[c] ?? null) !== JSON.stringify(k!.campos_chaves[c] ?? null)).map(c => [c, campos_chaves[c] ?? null]))
      const limpo = Object.fromEntries(Object.entries(resto).map(([c, v]) => [c, v === '' ? null : v]))
      await crm('PATCH', `/contatos/${id}`, { ...limpo, ...(Object.keys(camposMudaram).length ? { campos: camposMudaram } : {}) })
      setEditando(null); setMsg('Salvo.'); ficha.recarregar()
    } catch (e) { setMsg((e as Error).message) }
  }
  async function ligarErp() {
    const doc = window.prompt('CPF ou CNPJ para cadastrar no ERP (ou o número de um cliente que já existe no ERP, com # na frente, ex.: #123):')
    if (!doc?.trim()) return
    try {
      const r = await crm<{ cliente_erp_id: number }>('POST', `/contatos/${id}/erp`, doc.trim().startsWith('#') ? { cliente_erp_id: Number(doc.trim().slice(1)) } : { cpf_cnpj: doc.trim() })
      setMsg(`Ligado ao cliente ${r.cliente_erp_id} do ERP.`); ficha.recarregar()
    } catch (e) { setMsg((e as Error).message) }
  }

  if (ficha.erro && !k) return <div className="p-6"><Notice tone="error">{ficha.erro}</Notice></div>
  if (!k) return <div className="p-6"><Notice>Carregando…</Notice></div>
  const conversa = k.conversas[0]
  return <div className="min-h-[calc(100dvh-var(--app-header-h))] bg-[#fafafa]">
    <header className="border-b border-[#ececef] bg-white px-4 py-3 md:px-6">
      <Link href="/crm/contatos" className="text-[12.5px] text-[#636366] hover:underline">← Contatos</Link>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[#e9e7f5] text-[15px] font-semibold text-[#4b3f8f]">
          {/* Foto de outro domínio (perfil do canal), pequena: sem otimização do next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {k.foto ? <img src={k.foto} alt="" className="size-full object-cover" /> : k.nome.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[20px] font-semibold">{k.nome}</h1>
          <p className="text-[13px] text-[#636366]">{[k.cargo, k.empresa ? <Link key="e" href={`/crm/empresas/${k.empresa_id}`} className="underline">{k.empresa}</Link> : null].filter(Boolean).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ' · ', x] : [x]), [])}
            {k.canais?.length ? <span className="ml-2 text-[12px] text-[#8e8e93]">{k.canais.join(' · ')}</span> : null}</p>
        </div>
        <span className="rounded-full bg-[#f2f2f4] px-2.5 py-1 text-[12px]">{CICLO_ROTULO[k.ciclo]}</span>
        <span title="Pontuação" className="rounded-full bg-[#fff4e0] px-2.5 py-1 text-[12px] text-[#8a5a00]">★ {k.pontuacao}</span>
        <div className="flex flex-wrap gap-2">
          {conversa ? <Link href={`/atendimento?c=${conversa.id}`} className="inline-flex h-9 items-center rounded-lg bg-[#111] px-3 text-[13px] font-medium text-white">Conversar</Link> : null}
          <button type="button" onClick={() => setMesclar(true)} className="h-9 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Mesclar</button>
          <button type="button" onClick={async () => {
            if (!window.confirm(`Excluir ${k.nome}? Conversas, mensagens, negócios, atividades e arquivos vão junto, sem volta.`)) return
            try { await crm('DELETE', `/contatos/${id}`); router.push('/crm/contatos') } catch (e) { setMsg((e as Error).message) }
          }} className="h-9 rounded-lg border border-[#f0d4d4] bg-white px-3 text-[13px] text-[#a33]">Excluir</button>
        </div>
      </div>
      {msg ? <p role="status" className="mt-2 text-[13px] text-[#555]">{msg}</p> : null}
    </header>
    <div className="grid gap-4 p-4 md:p-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="grid h-fit gap-4">
        <Card title="Dados">
          {editando ? <form className="grid gap-2 text-[13px]" onSubmit={e => { e.preventDefault(); void salvar() }}>
            {([['nome', 'Nome'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['cargo', 'Cargo'], ['empresa', 'Empresa (nome; cria se não existir)'], ['origem', 'Origem']] as const).map(([c, r]) =>
              <label key={c} className="text-[#555]">{r}<input value={(editando[c] as string) ?? ''} onChange={e => setEditando({ ...editando, [c]: e.target.value || null })} className={campoCls} /></label>)}
            <label className="text-[#555]">Fase<select value={editando.ciclo as string} onChange={e => setEditando({ ...editando, ciclo: e.target.value })} className={campoCls}>{Object.entries(CICLO_ROTULO).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></label>
            <label className="text-[#555]">Responsável<select value={(editando.responsavel as string) ?? 'ninguem'} onChange={e => setEditando({ ...editando, responsavel: e.target.value })} className={campoCls}><option value="ninguem">Ninguém</option>{membros.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <EditorCampos campos={campos} valores={editando.campos_chaves as Record<string, unknown>} onChange={v => setEditando({ ...editando, campos_chaves: v })} />
            <div className="flex gap-2"><button type="submit" className="h-9 rounded-lg bg-[#111] px-4 font-medium text-white">Salvar</button><button type="button" onClick={() => setEditando(null)} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Cancelar</button></div>
          </form> : <>
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-y-1 text-[13px]">
              {[['Telefone', k.telefone], ['E-mail', k.email], ['Cargo', k.cargo], ['Empresa', k.empresa], ['Origem', k.origem], ['Responsável', membros.find(m => m.id === k.responsavel_id)?.name ?? (k.responsavel_id ? 'equipe' : undefined)], ['Criado', data(k.criado_em)]]
                .map(([r, v]) => <div key={r} className="contents"><dt className="text-[#8e8e93]">{r}</dt><dd className="break-words">{v || '—'}</dd></div>)}
            </dl>
            <div className="mt-3 border-t border-[#f2f2f4] pt-3"><p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#8e8e93]">Campos</p><MostrarCampos campos={campos} valores={k.campos_chaves} /></div>
            <button type="button" onClick={() => setEditando({ nome: k.nome, telefone: k.telefone ?? '', email: k.email ?? '', cargo: k.cargo ?? '', empresa: k.empresa ?? '', origem: k.origem ?? '', ciclo: k.ciclo, responsavel: k.responsavel_id ?? 'ninguem', campos_chaves: { ...k.campos_chaves } })}
              className="mt-3 h-8 rounded-lg border border-[#e2e2e2] px-3 text-[13px]">Editar</button>
          </>}
        </Card>
        <Card title="Etiquetas"><Etiquetas id={id} atuais={k.etiquetas ?? []} onMudou={ficha.recarregar} /></Card>
        <Card title="Resumo">
          <dl className="grid grid-cols-2 gap-2 text-[13px]">
            <div><dt className="text-[#8e8e93]">Compras</dt><dd className="font-medium">{k.compras.quantidade} · {dinheiro(k.compras.total_gasto)}</dd></div>
            <div><dt className="text-[#8e8e93]">Avaliação</dt><dd className="font-medium">{k.avaliacoes ? `${k.avaliacoes.media} (${k.avaliacoes.quantidade})` : '—'}</dd></div>
            <div><dt className="text-[#8e8e93]">Negócios abertos</dt><dd className="font-medium">{k.negocios.filter(n => n.situacao === 'aberto').length}</dd></div>
            <div><dt className="text-[#8e8e93]">ERP</dt><dd className="font-medium">{k.cliente_erp_id ? <Link className="underline" href={`/erp/cadastros/clientes?id=${k.cliente_erp_id}`}>Cliente {k.cliente_erp_id}</Link> : <button type="button" onClick={() => void ligarErp()} className="text-[#2563eb] underline">Ligar ao ERP</button>}</dd></div>
          </dl>
        </Card>
      </div>
      <div className="min-w-0">
        <div role="tablist" className="mb-3 flex w-fit rounded-lg bg-[#efeff1] p-0.5 text-[13px]">
          {([['linha', 'Linha do tempo'], ['negocios', `Negócios (${k.negocios.length})`], ['atividades', 'Atividades']] as const).map(([a, r]) =>
            <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)} className={`rounded-md px-3 py-1 ${aba === a ? 'bg-white font-medium shadow-sm' : 'text-[#636366]'}`}>{r}</button>)}
        </div>
        {aba === 'linha' ? <LinhaDoTempo id={id} membros={membros} /> : null}
        {aba === 'negocios' ? <div className="grid gap-2">
          <NovoNegocio contatoId={id} onCriado={() => ficha.recarregar()} />
          {k.negocios.map(n => <Link key={n.id} href={`/crm/negocios?negocio=${n.id}`} className="flex items-center gap-3 rounded-xl border border-[#ececef] bg-white px-4 py-3 text-[13px] hover:border-[#c7c7cc]">
            <span className="min-w-0 flex-1"><span className="block font-medium">{n.titulo}</span><span className="text-[12px] text-[#8e8e93]">{n.funil} · {n.etapa}{n.previsao ? ` · previsão ${data(n.previsao)}` : ''}</span></span>
            <span className={`rounded-full px-2 py-0.5 text-[11.5px] ${n.situacao === 'ganho' ? 'bg-[#e9f7ec] text-[#22743a]' : n.situacao === 'perdido' ? 'bg-[#f2f2f4] text-[#636366]' : 'bg-[#e8f3ff] text-[#1d5fa8]'}`}>{n.situacao}</span>
            <span className="w-24 text-right font-medium">{n.valor !== undefined ? dinheiro(n.valor) : '—'}</span></Link>)}
          {!k.negocios.length ? <p className="text-[13px] text-[#8e8e93]">Nenhum negócio ainda.</p> : null}
        </div> : null}
        {aba === 'atividades' ? <div className="grid gap-3">
          <NovaAtividade ligacoes={{ contato_id: id, empresa_id: k.empresa_id }} membros={membros} onCriada={atividades.recarregar} />
          <ListaAtividades atividades={atividades.dados?.atividades ?? []} membros={membros} onMudou={atividades.recarregar} mostrarLigacoes={false} />
        </div> : null}
      </div>
    </div>
    {mesclar ? <Mesclar id={id} nome={k.nome} onFechar={() => setMesclar(false)} onFeito={() => { setMesclar(false); setMsg('Contatos mesclados.'); ficha.recarregar() }} /> : null}
  </div>
}

function LinhaDoTempo({ id, membros }: { id: string; membros: { id: string; name: string }[] }) {
  const [tipos, setTipos] = useState<string[]>([])
  const [eventos, setEventos] = useState<Evento[] | null>(null)
  const [mais, setMais] = useState<string | undefined>()
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    let vivo = true
    crm<{ eventos: Evento[]; proximo_antes_de?: string }>('GET', `/contatos/${id}/linha-do-tempo`, { limite: 50, ...(tipos.length ? { tipos } : {}) })
      .then(r => { if (vivo) { setEventos(r.eventos); setMais(r.proximo_antes_de) } }, e => vivo && setErro(e.message))
    return () => { vivo = false }
  }, [id, tipos])
  async function carregarMais() {
    const r = await crm<{ eventos: Evento[]; proximo_antes_de?: string }>('GET', `/contatos/${id}/linha-do-tempo`, { limite: 50, antes_de: mais, ...(tipos.length ? { tipos } : {}) })
    setEventos(e => [...(e ?? []), ...r.eventos]); setMais(r.proximo_antes_de)
  }
  return <div>
    <div className="mb-3 flex flex-wrap gap-1.5 text-[12px]">
      {Object.entries(NOME_EVENTO).map(([t, r]) => { const on = tipos.includes(t); return <button key={t} type="button" aria-pressed={on} onClick={() => setTipos(on ? tipos.filter(x => x !== t) : [...tipos, t])}
        className={`rounded-full border px-2.5 py-0.5 ${on ? 'border-[#111] bg-[#111] text-white' : 'border-[#e2e2e2] bg-white'}`}>{r}</button> })}
    </div>
    {erro ? <Notice tone="error">{erro}</Notice> : !eventos ? <Notice>Carregando…</Notice> : !eventos.length ? <p className="text-[13px] text-[#8e8e93]">Nada por aqui ainda.</p> :
      <ol className="relative grid gap-2 border-l border-[#e5e5ea] pl-4">{eventos.map((e, i) => <li key={i} className="relative rounded-xl border border-[#ececef] bg-white px-3 py-2 text-[13px]">
        <span aria-hidden className="absolute -left-[21px] top-3 size-2.5 rounded-full ring-2 ring-[#fafafa]" style={{ background: COR_EVENTO[e.tipo] ?? '#999' }} />
        <p className="flex flex-wrap items-baseline gap-x-2"><b className="font-medium">{e.titulo}</b><span className="text-[12px] text-[#8e8e93]">{dataHora(e.em)}{e.por_id ? ` · ${membros.find(m => m.id === e.por_id)?.name ?? 'equipe'}` : ''}</span></p>
        {e.detalhe ? <p className="mt-0.5 whitespace-pre-wrap break-words text-[#444]">{e.detalhe}</p> : null}
        {e.tipo === 'mensagem' && e.referencia_id ? <Link href={`/atendimento?c=${e.referencia_id}`} className="text-[12px] text-[#2563eb] underline">abrir conversa</Link> : null}
      </li>)}</ol>}
    {mais ? <button type="button" onClick={() => void carregarMais()} className="mt-3 h-8 rounded-lg border border-[#e2e2e2] bg-white px-3 text-[13px]">Mais antigos</button> : null}
  </div>
}

function Etiquetas({ id, atuais, onMudou }: { id: string; atuais: string[]; onMudou: () => void }) {
  const todas = useCrm<{ etiquetas: { id: string; nome: string; cor: string }[] }>('/etiquetas')
  const [erro, setErro] = useState<string | null>(null)
  const lista = todas.dados?.etiquetas ?? []
  if (!lista.length) return <p className="text-[13px] text-[#8e8e93]">Nenhuma etiqueta criada. <Link href="/crm/configuracoes" className="underline">Criar</Link></p>
  return <div><div className="flex flex-wrap gap-1.5">{lista.map(t => { const on = atuais.includes(t.nome); return <button key={t.id} type="button" aria-pressed={on}
    onClick={async () => { try { await crm('PUT', `/contatos/${id}/etiquetas`, on ? { tirar: [t.nome] } : { colocar: [t.nome] }); onMudou() } catch (e) { setErro((e as Error).message) } }}
    className="rounded-full border px-2.5 py-0.5 text-[12px]" style={on ? { background: t.cor, borderColor: t.cor, color: '#fff' } : { borderColor: '#e2e2e2', color: '#555' }}>{t.nome}</button> })}</div>
    {erro ? <p role="alert" className="mt-1 text-[12.5px] text-[#a12b2b]">{erro}</p> : null}</div>
}

function NovoNegocio({ contatoId, onCriado }: { contatoId: string; onCriado: () => void }) {
  const [titulo, setTitulo] = useState(''), [valor, setValor] = useState(''), [erro, setErro] = useState<string | null>(null)
  return <form className="flex flex-wrap gap-1.5 rounded-xl border border-dashed border-[#d6d6db] bg-white p-2 text-[13px]" onSubmit={async e => {
    e.preventDefault(); if (!titulo.trim()) return
    try { await crm('POST', '/negocios', { titulo: titulo.trim(), contato_id: contatoId, ...(valor ? { valor: Number(valor.replace(/\./g, '').replace(',', '.')) } : {}) }); setTitulo(''); setValor(''); setErro(null); onCriado() } catch (err) { setErro((err as Error).message) }
  }}>
    <input value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Novo negócio para este contato" aria-label="Título do negócio" className="h-8 min-w-0 flex-1 rounded-md border border-[#e2e2e2] px-2" />
    <input value={valor} onChange={e => setValor(e.target.value)} placeholder="Valor (R$)" inputMode="decimal" aria-label="Valor" className="h-8 w-28 rounded-md border border-[#e2e2e2] px-2" />
    <button type="submit" className="h-8 rounded-md bg-[#111] px-3 text-white">Criar</button>
    {erro ? <p role="alert" className="w-full text-[#a12b2b]">{erro}</p> : null}
  </form>
}

function Mesclar({ id, nome, onFechar, onFeito }: { id: string; nome: string; onFechar: () => void; onFeito: () => void }) {
  const [busca, setBusca] = useState('')
  const [achados, setAchados] = useState<{ id: string; nome: string; telefone?: string; email?: string; canais?: string[] }[]>([])
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    if (busca.trim().length < 2) return
    const t = setTimeout(() => void crm<{ contatos: typeof achados }>('GET', '/contatos', { busca: busca.trim(), limite: 8 }).then(r => setAchados(r.contatos.filter(c => c.id !== id)), () => undefined), 250)
    return () => clearTimeout(t)
  }, [busca, id])
  return <div role="dialog" aria-modal="true" aria-label="Mesclar contatos" className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4">
    <div className="w-full max-w-md rounded-2xl bg-white p-5 text-[13px] shadow-xl">
      <h2 className="text-[16px] font-semibold">Juntar outro contato em {nome}</h2>
      <p className="mt-1 text-[#636366]">Conversas, canais, etiquetas, negócios, atividades e compras do outro passam para {nome}. O outro deixa de existir.</p>
      <input autoFocus value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar o outro contato" aria-label="Buscar contato" className={`${campoCls} mt-3`} />
      <ul className="mt-2 grid gap-1">{achados.map(c => <li key={c.id}><button type="button" onClick={async () => {
        if (!window.confirm(`Juntar ${c.nome} em ${nome}? Não dá para desfazer.`)) return
        try { await crm('POST', `/contatos/${id}/mesclar`, { com: c.id }); onFeito() } catch (e) { setErro((e as Error).message) }
      }} className="w-full rounded-lg border border-[#ececef] px-3 py-2 text-left hover:bg-[#f7f7f8]"><b className="font-medium">{c.nome}</b><span className="block text-[12px] text-[#8e8e93]">{[c.telefone, c.email, c.canais?.join(' · ')].filter(Boolean).join(' · ')}</span></button></li>)}</ul>
      {erro ? <p role="alert" className="mt-2 text-[#a12b2b]">{erro}</p> : null}
      <div className="mt-4 text-right"><button type="button" onClick={onFechar} className="h-9 rounded-lg border border-[#e2e2e2] px-4">Fechar</button></div>
    </div>
  </div>
}
