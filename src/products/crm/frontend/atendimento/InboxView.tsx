'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuth, useOrganization } from '@clerk/nextjs'
import { IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconArrowsSort, IconCornerDownLeft, IconSearch, IconX } from '@tabler/icons-react'
import { deniedMessage, supabase, type Channel, type Conversation, type Folder, type Tag } from '../data'
import {
  colocarConversa, digitosDaBusca, juntarPaginas, limparBusca, PAGINA_CONVERSAS, STATUS_DA_SITUACAO, type Filtros, type Linha, type Ordem, type Situacao,
} from './caixaDeEntrada'
import { type Member, STATUS, SORT, Menu, CORES_PASTA, Tecla, foraDeCampo } from './pecas'
import { menuAtual, publicarMenu, type Contagens } from './estadoMenuAtendimento'
import { CartaoConversa } from './CartaoConversa'
import { alterarPasta, carregarPastas, criarPasta, excluirPasta, marcarPasta, pastasDasConversas } from './pastas'
import { Chat } from './Chat'

const SELECT_CONVERSA = 'id, number, priority, status, assignee, last_message_at, last_inbound_at, last_preview, unread, contact_id, channel_id, sla_alerted_at, team_id, contact:contacts(id, name, phone, email), channel:channels(id, kind, name, status, provider)'

/** Contatos cujo nome ou telefone batem com a busca (a busca da lista também olha a última mensagem). */
async function contatosDaBusca(orgId: string, busca: string) {
  const q = limparBusca(busca), digitos = digitosDaBusca(q)
  if (!q) return []
  const r = await supabase().from('contacts').select('id').eq('workspace_id', orgId)
    .or(digitos ? `name.ilike.*${q}*,phone.like.*${digitos}*` : `name.ilike.*${q}*`).limit(100)
  return (r.data ?? []).map(x => x.id as string)
}

/**
 * Consulta de conversas com os filtros da tela, feita no banco (a mesma regra de `confere`). `escopo` deixa de fora o
 * "de quem" e a busca (para as contagens das abas e do menu). A pasta entra pela ligação com a conversa, que o banco só
 * mostra para o dono da pasta.
 */
function consultaConversas(orgId: string, f: Filtros, eu: string | null | undefined, o: { select: string; contar?: boolean; escopo?: boolean; contatos?: string[] }) {
  let select = f.etiqueta ? o.select.replace(/contact:contacts\(([^)]*)\)/, 'contact:contacts!inner($1, contact_tags!inner(tag_id))') + (o.select.includes('contact:contacts') ? '' : ', contact:contacts!inner(contact_tags!inner(tag_id))') : o.select
  if (f.pasta) select += ', folder_conversations!inner(folder_id)'
  let req = supabase().from('conversations').select(select, o.contar ? { count: 'exact', head: true } : undefined).eq('workspace_id', orgId)
  if (f.situacao !== 'todas') req = req.eq('status', STATUS_DA_SITUACAO[f.situacao])
  if (f.canal) req = req.eq('channel_id', f.canal)
  if (f.etiqueta) req = req.eq('contact.contact_tags.tag_id', f.etiqueta)
  if (f.pasta) req = req.eq('folder_conversations.folder_id', f.pasta)
  if (o.escopo) return req
  if (f.deQuem === 'minhas') req = req.eq('assignee', eu ?? '')
  if (f.deQuem === 'sem') req = req.is('assignee', null)
  const q = limparBusca(f.busca)
  if (q) {
    const n = /^#?(\d{1,9})$/.exec(q)?.[1]
    req = req.or([`last_preview.ilike.*${q}*`, ...(n ? [`number.eq.${n}`] : []), ...(o.contatos?.length ? [`contact_id.in.(${o.contatos.join(',')})`] : [])].join(','))
  }
  return req
}

/** Conversas do banco viram linhas da lista, com as etiquetas dos contatos e as pastas da pessoa. */
async function completar(orgId: string, conversas: Conversation[]): Promise<Linha[]> {
  const contatos = [...new Set(conversas.map(c => c.contact_id))]
  const [r, pastas] = await Promise.all([
    contatos.length ? supabase().from('contact_tags').select('contact_id, tag_id').eq('workspace_id', orgId).in('contact_id', contatos) : Promise.resolve({ data: [] }),
    pastasDasConversas(orgId, conversas.map(c => c.id)),
  ])
  const porContato = new Map<string, string[]>()
  for (const x of (r.data ?? []) as { contact_id: string; tag_id: string }[]) porContato.set(x.contact_id, [...(porContato.get(x.contact_id) ?? []), x.tag_id])
  return conversas.map(c => {
    const { contact, folder_conversations: _ligacoes, ...resto } = c as Conversation & { contact: (Conversation['contact'] & { contact_tags?: unknown }) | null; folder_conversations?: unknown }
    const { contact_tags: _tags, ...contato } = contact ?? ({} as Record<string, unknown>)
    return { ...resto, contact: contact ? contato as Conversation['contact'] : null, tags: porContato.get(c.contact_id) ?? [], folders: pastas.get(c.id) ?? [] }
  })
}

async function buscarPagina(orgId: string, f: Filtros, eu: string | null | undefined, inicio: number, quantas: number) {
  const contatos = limparBusca(f.busca) ? await contatosDaBusca(orgId, f.busca) : []
  const desc = f.ordem !== 'antigas'
  let req = consultaConversas(orgId, f, eu, { select: SELECT_CONVERSA, contatos })
  if (f.ordem === 'nao_lidas') req = req.order('unread', { ascending: false })
  if (f.ordem === 'prioridade') req = req.order('priority', { ascending: false })
  const r = await req.order('last_message_at', { ascending: !desc }).order('id', { ascending: !desc }).range(inicio, inicio + quantas - 1)
  if (r.error) throw new Error(r.error.message)
  return completar(orgId, (r.data ?? []) as unknown as Conversation[])
}

async function contar(orgId: string, f: Filtros, eu: string | null | undefined, canais: Channel[], etiquetas: Tag[], pastas: Folder[]): Promise<Contagens> {
  const n = async (req: PromiseLike<{ count: number | null }>) => (await req).count ?? 0
  const base = { select: 'id', contar: true, escopo: true }
  const emAndamento = { situacao: 'todas', deQuem: 'todas', ordem: 'recentes', canal: null, etiqueta: null, pasta: null, busca: '' } satisfies Filtros
  const abertas = (extra: Partial<Filtros>) => consultaConversas(orgId, { ...emAndamento, ...extra }, eu, base).neq('status', 'fechada')
  const [todas, minhas, sem, total, porCanal, porEtiqueta, porPasta] = await Promise.all([
    n(consultaConversas(orgId, f, eu, base)),
    n(consultaConversas(orgId, f, eu, base).eq('assignee', eu ?? '')),
    n(consultaConversas(orgId, f, eu, base).is('assignee', null)),
    n(abertas({})),
    Promise.all(canais.map(async c => [c.id, await n(abertas({ canal: c.id }))] as const)),
    Promise.all(etiquetas.map(async t => [t.id, await n(abertas({ etiqueta: t.id }))] as const)),
    Promise.all(pastas.map(async p => [p.id, await n(abertas({ pasta: p.id }))] as const)),
  ])
  return { todas, minhas, sem, abertas: total, porCanal: Object.fromEntries(porCanal), porEtiqueta: Object.fromEntries(porEtiqueta), porPasta: Object.fromEntries(porPasta) }
}

/** Caixa de entrada ao vivo: menu (pastas, caixas e etiquetas), a lista de conversas, o chat e o contato. */
export function InboxView() {
  const { orgId, userId, isLoaded } = useAuth()
  const { memberships } = useOrganization({ memberships: { pageSize: 100 } })
  const members = useMemo<Member[]>(() => (memberships?.data ?? []).map(m => ({
    id: m.publicUserData?.userId ?? '', image: m.publicUserData?.imageUrl,
    name: [m.publicUserData?.firstName, m.publicUserData?.lastName].filter(Boolean).join(' ') || m.publicUserData?.identifier || 'Pessoa',
  })).filter(m => m.id), [memberships?.data])
  const memberOf = useCallback((id: string | null) => (id ? members.find(m => m.id === id) ?? { id, name: 'Alguém da equipe' } : null), [members])

  const router = useRouter(), pathname = usePathname(), params = useSearchParams()
  const selected = params.get('c')
  const select = useCallback((id: string | null) => router.replace(id ? `${pathname}?c=${id}` : pathname, { scroll: false }), [router, pathname])

  // O filtro pode vir no endereço (?pasta=…), quando o menu do Otto traz de volta para a caixa de entrada.
  const [f, setF] = useState<Filtros>(() => ({ situacao: 'abertas', deQuem: 'todas', ordem: 'recentes', canal: params.get('canal'), etiqueta: params.get('etiqueta'), pasta: params.get('pasta'), busca: '' }))
  const mudar = (mudanca: Partial<Filtros>) => setF(atual => ({ ...atual, ...mudanca }))
  const [textoBusca, setTextoBusca] = useState('')
  /** Sobe quando a conexão em tempo real volta (ou a cada 15 s enquanto ela está fora): tudo é buscado de novo. */
  const [versao, setVersao] = useState(0)
  const [rows, setRows] = useState<Linha[] | null>(null)
  const [tudoCarregado, setTudoCarregado] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [avulsa, setAvulsa] = useState<Linha | null>(null)   // a conversa aberta pelo link, fora do que a lista carregou
  const [channels, setChannels] = useState<Channel[] | null>(null)
  const [tags, setTags] = useState<Tag[]>([])
  const [pastas, setPastas] = useState<Folder[]>([])
  const [contagens, setContagens] = useState<Contagens | null>(null)
  const [versaoContagens, setVersaoContagens] = useState(0)
  const [showContact, setShowContact] = useState(true)
  const [aviso, setAviso] = useState<string | null>(null)

  // O tempo real lê os filtros e a lista mais recentes sem assinar de novo a cada mudança.
  const estado = useRef({ f, tudoCarregado, quantas: PAGINA_CONVERSAS })
  useEffect(() => { estado.current = { f, tudoCarregado, quantas: Math.max(PAGINA_CONVERSAS, Math.min(rows?.length ?? 0, 200)) } }, [f, tudoCarregado, rows?.length])

  // A busca vai para o banco 300 ms depois da última tecla.
  useEffect(() => {
    const t = setTimeout(() => setF(atual => (atual.busca === textoBusca ? atual : { ...atual, busca: textoBusca })), 300)
    return () => clearTimeout(t)
  }, [textoBusca])

  // Primeira página (de novo quando os filtros mudam ou a conexão volta).
  useEffect(() => {
    if (!isLoaded || !orgId) return
    let live = true
    void buscarPagina(orgId, f, userId, 0, estado.current.quantas).then(page => {
      if (!live) return
      setRows(page); setTudoCarregado(page.length < estado.current.quantas)
    }).catch(() => { if (live) setRows(r => r ?? []) })
    return () => { live = false }
  }, [isLoaded, orgId, userId, f, versao])

  useEffect(() => {
    if (!isLoaded || !orgId) return
    let live = true
    void Promise.all([
      supabase().from('channels').select('id, kind, name, external_id, display, status, provider, last_error, created_at').eq('workspace_id', orgId).order('created_at'),
      supabase().from('tags').select('id, name, color').eq('workspace_id', orgId).order('name'),
      carregarPastas(orgId),
    ]).then(([ch, t, p]) => { if (live) { setChannels((ch.data ?? []) as Channel[]); setTags((t.data ?? []) as Tag[]); setPastas(p) } })
    return () => { live = false }
  }, [isLoaded, orgId, versao])

  useEffect(() => {
    if (!orgId || !channels) return
    let live = true
    const t = setTimeout(() => void contar(orgId, f, userId, channels, tags, pastas).then(c => { if (live) setContagens(c) }).catch(() => undefined), 400)
    return () => { live = false; clearTimeout(t) }
    // A busca e o "de quem" não mudam as contagens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, userId, f.situacao, f.canal, f.etiqueta, f.pasta, channels, tags, pastas, versao, versaoContagens])

  /** Busca de novo uma conversa e põe no lugar certo da lista (ou tira dela). */
  const atualizarConversa = useCallback(async (id: string) => {
    if (!orgId) return
    const r = await supabase().from('conversations').select(SELECT_CONVERSA).eq('id', id).eq('workspace_id', orgId).maybeSingle()
    const [linha] = r.data ? await completar(orgId, [r.data as unknown as Conversation]) : [null]
    setRows(lista => lista && colocarConversa(lista, id, linha, estado.current.f, userId, estado.current.tudoCarregado))
    setAvulsa(atual => (atual?.id === id ? linha : atual))
    setVersaoContagens(v => v + 1)
  }, [orgId, userId])

  // Tempo real: cada conversa que muda é buscada de novo sozinha. Se a conexão cai, busca tudo a cada 15 s até ela voltar.
  useEffect(() => {
    if (!orgId) return
    const db = supabase()
    let poll: ReturnType<typeof setInterval> | null = null
    let caiu = false
    const channel = db.channel('inbox:' + orgId)
      .on('postgres_changes', { event: '*', schema: 'crm', table: 'conversations', filter: `workspace_id=eq.${orgId}` }, payload => {
        const id = ((payload.new as { id?: string })?.id ?? (payload.old as { id?: string })?.id)
        if (id) void atualizarConversa(id)
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          if (poll) { clearInterval(poll); poll = null }
          if (caiu) { caiu = false; setVersao(v => v + 1) }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          caiu = true
          poll ??= setInterval(() => setVersao(v => v + 1), 15000)
        }
      })
    return () => { if (poll) clearInterval(poll); void db.removeChannel(channel) }
  }, [orgId, atualizarConversa])

  async function carregarMais() {
    if (!orgId || !rows || tudoCarregado || carregando) return
    setCarregando(true)
    try {
      const page = await buscarPagina(orgId, f, userId, rows.length, PAGINA_CONVERSAS)
      setRows(atual => juntarPaginas(atual ?? [], page, f.ordem)); setTudoCarregado(page.length < PAGINA_CONVERSAS)
    } catch { /* tenta de novo na próxima rolagem */ } finally { setCarregando(false) }
  }

  // Conversa aberta pelo link que a lista não trouxe (outro filtro, ou mais para baixo).
  const naLista = !!selected && !!rows?.some(c => c.id === selected)
  useEffect(() => {
    if (!orgId || !selected || naLista || rows === null) return
    let live = true
    void supabase().from('conversations').select(SELECT_CONVERSA).eq('id', selected).eq('workspace_id', orgId).maybeSingle()
      .then(async r => { const [linha] = r.data ? await completar(orgId, [r.data as unknown as Conversation]) : [null]; if (live) setAvulsa(linha) })
    return () => { live = false }
  }, [orgId, selected, naLista, rows === null]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- pastas ----
  const falhou = (e: unknown) => setAviso((e as Error).message)
  async function novaPasta(nome: string) {
    if (!orgId) return null
    try {
      const p = await criarPasta(orgId, nome, CORES_PASTA[pastas.length % CORES_PASTA.length], pastas.length)
      setPastas(atual => [...atual, p]); return p
    } catch (e) { falhou(e); return null }
  }
  function mudarPasta(id: string, mudanca: Partial<Pick<Folder, 'name' | 'color'>>) {
    setPastas(atual => atual.map(p => (p.id === id ? { ...p, ...mudanca } : p)))
    alterarPasta(id, mudanca).catch(e => { falhou(e); setVersao(v => v + 1) })
  }
  function apagarPasta(id: string) {
    setPastas(atual => atual.filter(p => p.id !== id))
    if (f.pasta === id) mudar({ pasta: null })
    setRows(lista => lista && lista.map(c => (c.folders.includes(id) ? { ...c, folders: c.folders.filter(x => x !== id) } : c)))
    excluirPasta(id).catch(e => { falhou(e); setVersao(v => v + 1) })
  }
  /** Põe ou tira a conversa da pasta; a lista muda na hora e volta atrás se o banco recusar. */
  const marcar = useCallback((conversa: string, pasta: string, dentro: boolean) => {
    if (!orgId) return
    const troca = (c: Linha) => (c.id !== conversa ? c : { ...c, folders: dentro ? [...new Set([...c.folders, pasta])] : c.folders.filter(x => x !== pasta) })
    setRows(lista => lista && (f.pasta === pasta && !dentro ? lista.filter(c => c.id !== conversa) : lista.map(troca)))
    setAvulsa(a => a && troca(a))
    marcarPasta(orgId, pasta, conversa, dentro).then(() => setVersaoContagens(v => v + 1)).catch(e => { falhou(e); void atualizarConversa(conversa) })
  }, [orgId, f.pasta, atualizarConversa])
  async function situacao(id: string, status: Linha['status']) {
    const { error } = await supabase().from('conversations').update({ status }).eq('id', id)
    if (error) setAviso(deniedMessage(error, 'Não foi possível atualizar a conversa.')); else void atualizarConversa(id)
  }

  const visible = rows ?? []
  const counts = { minhas: contagens?.minhas, sem: contagens?.sem, todas: contagens?.todas }
  const current = rows?.find(c => c.id === selected) ?? (avulsa?.id === selected ? avulsa : null)
  const tagById = useMemo(() => new Map(tags.map(t => [t.id, t])), [tags])
  const posicao = current ? visible.findIndex(c => c.id === current.id) : -1
  const anterior = posicao > 0 ? visible[posicao - 1].id : null
  const proxima = posicao >= 0 && posicao < visible.length - 1 ? visible[posicao + 1].id : null

  // O menu do Otto (CRM → Conversas) mostra as pastas, os canais e etiquetas daqui. Ao sair, fica o último estado, sem as ações.
  useEffect(() => {
    if (!channels) return
    publicarMenu({ ativo: true, canais: channels, etiquetas: tags, pastas, contagens, selecao: { canal: f.canal, etiqueta: f.etiqueta, pasta: f.pasta },
      selecionar: s => setF(atual => ({ ...atual, ...s })), criarPasta: novaPasta, alterarPasta: mudarPasta, excluirPasta: apagarPasta })
  })
  useEffect(() => () => { const m = menuAtual(); if (m) publicarMenu({ ...m, ativo: false }) }, [])

  // Atalhos fora de um campo: ↑/↓ andam pela lista (sem conversa aberta, abrem a primeira ou a última), ←/→ trocam a aba.
  // Enter responde (fica no Chat).
  const teclas = useRef({ visible, anterior, proxima, aberta: !!current, deQuem: f.deQuem })
  useEffect(() => { teclas.current = { visible, anterior, proxima, aberta: !!current, deQuem: f.deQuem } })
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !foraDeCampo(e) || document.querySelector('[role="dialog"], [role="menu"]')) return
      const t = teclas.current
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const alvo = t.aberta ? (e.key === 'ArrowDown' ? t.proxima : t.anterior) : (e.key === 'ArrowDown' ? t.visible[0] : t.visible[t.visible.length - 1])?.id
        if (!alvo) return
        e.preventDefault(); select(alvo)
        requestAnimationFrame(() => document.querySelector(`[data-conversa="${alvo}"]`)?.scrollIntoView({ block: 'nearest' }))
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const i = ABAS.findIndex(([id]) => id === t.deQuem)
        const nova = ABAS[(i + (e.key === 'ArrowRight' ? 1 : ABAS.length - 1)) % ABAS.length][0]
        e.preventDefault(); setF(atual => ({ ...atual, deQuem: nova }))
      }
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [select])

  if (rows === null || channels === null) return <div className="p-8 text-[14px] text-[#666]">Carregando…</div>
  if (!channels.length) {
    return (
      <div className="mx-auto max-w-xl px-6 py-16 text-center">
        <h1 className="text-[24px] font-semibold text-[#111]">Atendimento em um lugar só</h1>
        <p className="mt-2 text-[15px] text-[#555]">Conecte o WhatsApp, o Instagram ou o Messenger da empresa e responda todos os clientes daqui, com a equipe.</p>
        <Link href="/atendimento/canais" className="mt-6 inline-flex h-10 items-center rounded-lg bg-[#111] px-5 text-[14px] font-medium text-white">Conectar um canal</Link>
        <p className="mt-3 text-[13px] text-[#777]">Quer só conhecer? Crie um canal de teste.</p>
      </div>
    )
  }
  const filtro = f.canal ? channels.find(c => c.id === f.canal)?.name : f.etiqueta ? tagById.get(f.etiqueta)?.name : f.pasta ? pastas.find(p => p.id === f.pasta)?.name : null
  return (
    <div className="flex h-[calc(100dvh-var(--app-header-h))] min-h-0 gap-1.5 bg-[#f4f4f5] p-1.5 text-[#1c1c1e]">
      {/* ---------- lista ---------- */}
      <section aria-label="Conversas" className={`${current ? 'hidden md:flex' : 'flex'} w-full min-w-0 flex-col md:w-[340px] md:shrink-0`}>
        <header className="px-1.5 pb-2 pt-1.5">
          <div className="flex items-center gap-1">
            <h1 className="mr-1 text-[15px] font-semibold">{filtro ?? 'Conversas'}</h1>
            {filtro ? <button type="button" onClick={() => mudar({ canal: null, etiqueta: null, pasta: null })} title="Ver todas" aria-label="Limpar filtro" className="grid size-6 place-items-center rounded-md text-[#8e8e93] hover:bg-black/[0.05]"><IconX className="size-3.5" /></button> : null}
            <Menu label="Situação" value={f.situacao} options={STATUS} onChange={v => mudar({ situacao: v as Situacao })} />
            <span className="flex-1" />
            <Menu label="Ordem" value={f.ordem} options={SORT} onChange={v => mudar({ ordem: v as Ordem })} icon={<IconArrowsSort className="size-3.5" />} />
          </div>
          <div className="relative mt-2">
            <IconSearch className="pointer-events-none absolute left-2.5 top-2 size-4 text-[#8e8e93]" />
            <input value={textoBusca} onChange={e => setTextoBusca(e.target.value)} placeholder="Buscar nome, número, #conversa ou mensagem" aria-label="Buscar conversas"
              className="h-8 w-full rounded-lg border border-[#e5e5ea] bg-white pl-8 pr-2 text-[13px] outline-none focus:border-[#c7c7cc]" />
          </div>
          <div role="tablist" aria-label="De quem" className="mt-2 flex gap-1">
            {ABAS.map(([id, text]) => (
              <button key={id} type="button" role="tab" aria-selected={f.deQuem === id} onClick={() => mudar({ deQuem: id })}
                className={`h-7 whitespace-nowrap rounded-full px-2.5 text-[12.5px] ${f.deQuem === id ? 'bg-[#e4e4e7] font-medium text-[#111]' : 'text-[#636366] hover:bg-black/[0.04]'}`}>
                {text} <span className="text-[#8e8e93]">{counts[id] ?? ''}</span>
              </button>
            ))}
          </div>
        </header>
        {aviso ? <p role="alert" className="mx-1.5 mb-2 flex items-start gap-2 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[12.5px] text-[#8a2b2b]">{aviso}<button type="button" onClick={() => setAviso(null)} className="ml-auto" aria-label="Fechar aviso"><IconX className="size-3.5" /></button></p> : null}
        <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-2" onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) void carregarMais() }}>
          {!visible.length ? <li className="p-6 text-center text-[13px] text-[#8e8e93]">{f.pasta ? 'Nenhuma conversa nesta pasta. Use o ícone de pasta numa conversa para pôr aqui.' : 'Nenhuma conversa aqui.'}</li> : null}
          {visible.map(c => (
            <CartaoConversa key={c.id} c={c} aberta={selected === c.id} responsavel={memberOf(c.assignee)} etiquetas={tagById} pastas={pastas}
              onAbrir={() => select(c.id)} onMarcarPasta={(p, dentro) => marcar(c.id, p, dentro)} onCriarPasta={novaPasta} onSituacao={s => void situacao(c.id, s)} />
          ))}
          {visible.length && !tudoCarregado ? (
            <li className="p-3 text-center">
              <button type="button" onClick={() => void carregarMais()} disabled={carregando} className="text-[12.5px] text-[#636366] underline disabled:no-underline">
                {carregando ? 'Carregando…' : 'Mostrar mais conversas'}</button>
            </li>
          ) : null}
        </ul>
      </section>

      {current ? <Chat key={current.id} conversation={current} versao={versao} onChange={() => void atualizarConversa(current.id)} onBack={() => select(null)} members={members} memberOf={memberOf}
        showContact={showContact} onToggleContact={() => setShowContact(v => !v)} tags={tags}
        anterior={anterior ? () => select(anterior) : null} proxima={proxima ? () => select(proxima) : null}
        pastas={pastas} onMarcarPasta={(p, dentro) => marcar(current.id, p, dentro)} onCriarPasta={novaPasta} />
        : <SemConversa />}
    </div>
  )
}

const ABAS = [['minhas', 'Minhas'], ['sem', 'Sem responsável'], ['todas', 'Todas']] as const

/** O lado direito quando nenhuma conversa está aberta: um convite e os atalhos. */
function SemConversa() {
  return (
    <div className="hidden flex-1 place-items-center rounded-xl border border-[#ececef] bg-white md:grid">
      <div className="flex flex-col items-center text-center">
        <svg viewBox="0 0 160 110" className="h-[92px] w-[134px]" aria-hidden fill="none" strokeLinejoin="round">
          <path d="M80 18 146 52 80 86 14 52Z" fill="#fafafa" stroke="#e5e5ea" />
          <path d="M14 52v6l66 34 66-34v-6L80 86Z" fill="#f2f2f4" stroke="#e5e5ea" />
          <path d="M58 36c0-5 4-9 9-9h26c5 0 9 4 9 9v12c0 5-4 9-9 9H76l-9 8v-8c-5 0-9-4-9-9Z" fill="#fff" stroke="#c7c7cc" strokeWidth="1.5" />
          <circle cx="70" cy="42" r="2.2" fill="#aeaeb2" /><circle cx="80" cy="42" r="2.2" fill="#aeaeb2" /><circle cx="90" cy="42" r="2.2" fill="#aeaeb2" />
          <path d="M50 66c8 4 20 6 30 6" stroke="#e5e5ea" strokeDasharray="2 3" />
        </svg>
        <p className="mt-4 text-[15px] font-semibold text-[#1c1c1e]">Escolha uma conversa</p>
        <p className="mt-1 text-[13.5px] text-[#8e8e93]">Abra uma da lista para ler e responder.</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[12.5px] text-[#636366]">
          <span className="flex items-center gap-1.5"><Tecla><IconArrowUp className="size-3" /></Tecla><Tecla><IconArrowDown className="size-3" /></Tecla>Navegar</span>
          <span className="flex items-center gap-1.5"><Tecla><IconArrowLeft className="size-3" /></Tecla><Tecla><IconArrowRight className="size-3" /></Tecla>Trocar aba</span>
          <span className="flex items-center gap-1.5"><Tecla><IconCornerDownLeft className="size-3" /></Tecla>Responder</span>
        </div>
      </div>
    </div>
  )
}
