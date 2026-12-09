'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuth, useOrganization } from '@clerk/nextjs'
import { IconAddressBook, IconArrowsSort, IconInbox, IconMessageCircle, IconPlug, IconSearch, IconSettings } from '@tabler/icons-react'
import { supabase, time, type Channel, type Conversation, type Tag } from '../data'
import {
  colocarConversa, digitosDaBusca, juntarPaginas, limparBusca, PAGINA_CONVERSAS, STATUS_DA_SITUACAO, type Filtros, type Linha, type Ordem, type Situacao,
} from './caixaDeEntrada'
import { type Member, STATUS, SORT, ChannelIcon, initials, Menu, NavItem, Group } from './pecas'
import { Chat } from './Chat'

// ---------- page ----------

const SELECT_CONVERSA = 'id, status, assignee, last_message_at, last_inbound_at, last_preview, unread, contact_id, channel_id, sla_alerted_at, team_id, contact:contacts(id, name, phone, email), channel:channels(id, kind, name, status)'
type Contagens = { minhas: number; sem: number; todas: number; abertas: number; porCanal: Record<string, number>; porEtiqueta: Record<string, number> }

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
 * "de quem" e a busca (para as contagens das abas e do menu).
 */
function consultaConversas(orgId: string, f: Filtros, eu: string | null | undefined, o: { select: string; contar?: boolean; escopo?: boolean; contatos?: string[] }) {
  const select = f.etiqueta ? o.select.replace(/contact:contacts\(([^)]*)\)/, 'contact:contacts!inner($1, contact_tags!inner(tag_id))') + (o.select.includes('contact:contacts') ? '' : ', contact:contacts!inner(contact_tags!inner(tag_id))') : o.select
  let req = supabase().from('conversations').select(select, o.contar ? { count: 'exact', head: true } : undefined).eq('workspace_id', orgId)
  if (f.situacao !== 'todas') req = req.eq('status', STATUS_DA_SITUACAO[f.situacao])
  if (f.canal) req = req.eq('channel_id', f.canal)
  if (f.etiqueta) req = req.eq('contact.contact_tags.tag_id', f.etiqueta)
  if (o.escopo) return req
  if (f.deQuem === 'minhas') req = req.eq('assignee', eu ?? '')
  if (f.deQuem === 'sem') req = req.is('assignee', null)
  const q = limparBusca(f.busca)
  if (q) req = req.or([`last_preview.ilike.*${q}*`, ...(o.contatos?.length ? [`contact_id.in.(${o.contatos.join(',')})`] : [])].join(','))
  return req
}

/** Conversas do banco viram linhas da lista, com as etiquetas dos contatos. */
async function comEtiquetas(orgId: string, conversas: Conversation[]): Promise<Linha[]> {
  const contatos = [...new Set(conversas.map(c => c.contact_id))]
  const r = contatos.length ? await supabase().from('contact_tags').select('contact_id, tag_id').eq('workspace_id', orgId).in('contact_id', contatos) : { data: [] }
  const porContato = new Map<string, string[]>()
  for (const x of (r.data ?? []) as { contact_id: string; tag_id: string }[]) porContato.set(x.contact_id, [...(porContato.get(x.contact_id) ?? []), x.tag_id])
  return conversas.map(c => {
    const { contact, ...resto } = c as Conversation & { contact: (Conversation['contact'] & { contact_tags?: unknown }) | null }
    const { contact_tags: _tags, ...contato } = contact ?? ({} as Record<string, unknown>)
    return { ...resto, contact: contact ? contato as Conversation['contact'] : null, tags: porContato.get(c.contact_id) ?? [] }
  })
}

async function buscarPagina(orgId: string, f: Filtros, eu: string | null | undefined, inicio: number, quantas: number) {
  const contatos = limparBusca(f.busca) ? await contatosDaBusca(orgId, f.busca) : []
  const desc = f.ordem !== 'antigas'
  let req = consultaConversas(orgId, f, eu, { select: SELECT_CONVERSA, contatos })
  if (f.ordem === 'nao_lidas') req = req.order('unread', { ascending: false })
  const r = await req.order('last_message_at', { ascending: !desc }).order('id', { ascending: !desc }).range(inicio, inicio + quantas - 1)
  if (r.error) throw new Error(r.error.message)
  return comEtiquetas(orgId, (r.data ?? []) as unknown as Conversation[])
}

async function contar(orgId: string, f: Filtros, eu: string | null | undefined, canais: Channel[], etiquetas: Tag[]): Promise<Contagens> {
  const n = async (req: PromiseLike<{ count: number | null }>) => (await req).count ?? 0
  const base = { select: 'id', contar: true, escopo: true }
  const emAndamento = { situacao: 'todas', deQuem: 'todas', ordem: 'recentes', canal: null, etiqueta: null, busca: '' } satisfies Filtros
  const abertas = (extra: Partial<Filtros>) => consultaConversas(orgId, { ...emAndamento, ...extra }, eu, base).neq('status', 'fechada')
  const [todas, minhas, sem, total, porCanal, porEtiqueta] = await Promise.all([
    n(consultaConversas(orgId, f, eu, base)),
    n(consultaConversas(orgId, f, eu, base).eq('assignee', eu ?? '')),
    n(consultaConversas(orgId, f, eu, base).is('assignee', null)),
    n(abertas({})),
    Promise.all(canais.map(async c => [c.id, await n(abertas({ canal: c.id }))] as const)),
    Promise.all(etiquetas.map(async t => [t.id, await n(abertas({ etiqueta: t.id }))] as const)),
  ])
  return { todas, minhas, sem, abertas: total, porCanal: Object.fromEntries(porCanal), porEtiqueta: Object.fromEntries(porEtiqueta) }
}

/** Live inbox in four panes: views and boxes, the conversation list, the chat, and the contact. */
export function InboxView() {
  const { orgId, userId, isLoaded } = useAuth()
  const { memberships, organization } = useOrganization({ memberships: { pageSize: 100 } })
  const members = useMemo<Member[]>(() => (memberships?.data ?? []).map(m => ({
    id: m.publicUserData?.userId ?? '', image: m.publicUserData?.imageUrl,
    name: [m.publicUserData?.firstName, m.publicUserData?.lastName].filter(Boolean).join(' ') || m.publicUserData?.identifier || 'Pessoa',
  })).filter(m => m.id), [memberships?.data])
  const memberOf = useCallback((id: string | null) => (id ? members.find(m => m.id === id) ?? { id, name: 'Alguém da equipe' } : null), [members])

  const router = useRouter(), pathname = usePathname(), params = useSearchParams()
  const selected = params.get('c')
  const select = useCallback((id: string | null) => router.replace(id ? `${pathname}?c=${id}` : pathname, { scroll: false }), [router, pathname])

  const [f, setF] = useState<Filtros>({ situacao: 'abertas', deQuem: 'todas', ordem: 'recentes', canal: null, etiqueta: null, busca: '' })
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
  const [contagens, setContagens] = useState<Contagens | null>(null)
  const [versaoContagens, setVersaoContagens] = useState(0)
  const [showContact, setShowContact] = useState(true)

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
      supabase().from('channels').select('id, kind, name, external_id, display, status, last_error, created_at').eq('workspace_id', orgId).order('created_at'),
      supabase().from('tags').select('id, name, color').eq('workspace_id', orgId).order('name'),
    ]).then(([ch, t]) => { if (live) { setChannels((ch.data ?? []) as Channel[]); setTags((t.data ?? []) as Tag[]) } })
    return () => { live = false }
  }, [isLoaded, orgId, versao])

  useEffect(() => {
    if (!orgId || !channels) return
    let live = true
    const t = setTimeout(() => void contar(orgId, f, userId, channels, tags).then(c => { if (live) setContagens(c) }).catch(() => undefined), 400)
    return () => { live = false; clearTimeout(t) }
    // A busca e o "de quem" não mudam as contagens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, userId, f.situacao, f.canal, f.etiqueta, channels, tags, versao, versaoContagens])

  /** Busca de novo uma conversa e põe no lugar certo da lista (ou tira dela). */
  const atualizarConversa = useCallback(async (id: string) => {
    if (!orgId) return
    const r = await supabase().from('conversations').select(SELECT_CONVERSA).eq('id', id).eq('workspace_id', orgId).maybeSingle()
    const [linha] = r.data ? await comEtiquetas(orgId, [r.data as unknown as Conversation]) : [null]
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
      .then(async r => { const [linha] = r.data ? await comEtiquetas(orgId, [r.data as unknown as Conversation]) : [null]; if (live) setAvulsa(linha) })
    return () => { live = false }
  }, [orgId, selected, naLista, rows === null]) // eslint-disable-line react-hooks/exhaustive-deps

  const visible = rows ?? []
  const counts = { minhas: contagens?.minhas, sem: contagens?.sem, todas: contagens?.todas }
  const current = rows?.find(c => c.id === selected) ?? (avulsa?.id === selected ? avulsa : null)
  const tagById = useMemo(() => new Map(tags.map(t => [t.id, t])), [tags])

  if (rows === null || channels === null) return <div className="p-8 text-[14px] text-[#666]">Carregando…</div>
  if (!channels.length) {
    return (
      <div className="mx-auto max-w-xl px-6 py-16 text-center">
        <h1 className="text-[24px] font-semibold text-[#111]">Atendimento em um lugar só</h1>
        <p className="mt-2 text-[15px] text-[#555]">Conecte o WhatsApp, o Instagram ou o Messenger da empresa e responda todos os clientes daqui, com a equipe.</p>
        <Link href="/crm/canais" className="mt-6 inline-flex h-10 items-center rounded-lg bg-[#111] px-5 text-[14px] font-medium text-white">Conectar um canal</Link>
        <p className="mt-3 text-[13px] text-[#777]">Sem o app da Meta ainda? Crie um canal de teste para conhecer.</p>
      </div>
    )
  }
  const box = f.canal, label = f.etiqueta
  const allActive = !box && !label
  return (
    <div className="flex h-[calc(100dvh-var(--app-header-h))] min-h-0 bg-white text-[#1c1c1e]">
      {/* ---------- views and boxes ---------- */}
      <nav aria-label="Caixas do Inbox" className="hidden w-[232px] shrink-0 flex-col overflow-y-auto border-r border-[#ececef] bg-[#f7f7f8] px-2.5 py-3 lg:flex">
        <div className="mb-3 flex items-center gap-2 px-1.5">
          <span className="grid size-6 place-items-center rounded-md bg-[#111] text-[11px] font-bold text-white">{initials(organization?.name ?? 'Otto').slice(0, 1)}</span>
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{organization?.name ?? 'Inbox'}</span>
        </div>
        <NavItem active={allActive} onClick={() => mudar({ canal: null, etiqueta: null })} icon={<IconInbox className="size-4" />} label="Todas as conversas" count={contagens?.abertas} />
        <Group title="Ferramentas">
          <NavItem href="/crm/contatos" icon={<IconAddressBook className="size-4" />} label="Contatos" />
          <NavItem href="/crm/canais" icon={<IconPlug className="size-4" />} label="Canais" />
          <NavItem href="/crm/configuracoes" icon={<IconSettings className="size-4" />} label="Etiquetas e respostas" />
        </Group>
        <Group title="Caixas">
          {channels.map(ch => <NavItem key={ch.id} active={box === ch.id} onClick={() => mudar({ canal: box === ch.id ? null : ch.id, etiqueta: null })}
            icon={<ChannelIcon kind={ch.kind} />} label={ch.name + (ch.status === 'desconectado' ? ' (desconectado)' : '')} count={contagens?.porCanal[ch.id]} />)}
        </Group>
        <Group title="Etiquetas">
          {!tags.length ? <Link href="/crm/configuracoes" className="px-2.5 py-1 text-[12.5px] text-[#8e8e93] underline">Criar etiquetas</Link> : null}
          {tags.map(t => <NavItem key={t.id} active={label === t.id} onClick={() => mudar({ etiqueta: label === t.id ? null : t.id, canal: null })}
            icon={<span className="mx-1 size-2 rounded-full" style={{ background: t.color }} />} label={t.name} count={contagens?.porEtiqueta[t.id]} />)}
        </Group>
      </nav>

      {/* ---------- list ---------- */}
      <section aria-label="Conversas" className={`${current ? 'hidden md:flex' : 'flex'} w-full min-w-0 flex-col border-r border-[#ececef] md:w-[330px] md:shrink-0`}>
        <header className="border-b border-[#ececef] px-3 pb-2.5 pt-3">
          <div className="flex items-center gap-2">
            <h1 className="text-[15px] font-semibold">Conversas</h1>
            <Menu label="Situação" value={f.situacao} options={STATUS} onChange={v => mudar({ situacao: v as Situacao })} />
            <span className="flex-1" />
            <Menu label="Ordem" value={f.ordem} options={SORT} onChange={v => mudar({ ordem: v as Ordem })} icon={<IconArrowsSort className="size-3.5" />} />
          </div>
          <div className="relative mt-2.5">
            <IconSearch className="pointer-events-none absolute left-2.5 top-2 size-4 text-[#8e8e93]" />
            <input value={textoBusca} onChange={e => setTextoBusca(e.target.value)} placeholder="Buscar nome, número ou mensagem" aria-label="Buscar conversas"
              className="h-8 w-full rounded-lg bg-[#f2f2f4] pl-8 pr-2 text-[13px] outline-none focus:bg-white focus:ring-1 focus:ring-[#d1d1d6]" />
          </div>
          <div role="tablist" aria-label="De quem" className="mt-2.5 flex rounded-lg bg-[#f2f2f4] p-0.5">
            {([['minhas', 'Minhas'], ['sem', 'Sem responsável'], ['todas', 'Todas']] as const).map(([id, text]) => (
              <button key={id} type="button" role="tab" aria-selected={f.deQuem === id} onClick={() => mudar({ deQuem: id })}
                className={`h-7 flex-auto whitespace-nowrap rounded-md px-2 text-[12.5px] ${f.deQuem === id ? 'bg-white font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)]' : 'text-[#636366]'}`}>
                {text} <span className="text-[#8e8e93]">{counts[id] ?? ''}</span>
              </button>
            ))}
          </div>
          {box || label ? (
            <p className="mt-2 flex items-center gap-1.5 text-[12px] text-[#636366]">
              Filtrando: <b className="font-medium text-[#1c1c1e]">{box ? channels.find(c => c.id === box)?.name : tagById.get(label!)?.name}</b>
              <button type="button" onClick={() => mudar({ canal: null, etiqueta: null })} className="underline">limpar</button>
            </p>
          ) : null}
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto" onScroll={e => { const el = e.currentTarget; if (el.scrollHeight - el.scrollTop - el.clientHeight < 300) void carregarMais() }}>
          {!visible.length ? <li className="p-6 text-center text-[13px] text-[#8e8e93]">Nenhuma conversa aqui.</li> : null}
          {visible.map(c => {
            const who = memberOf(c.assignee)
            return (
              <li key={c.id}>
                <button type="button" onClick={() => select(c.id)} aria-current={selected === c.id}
                  className={`relative block w-full border-b border-[#f2f2f4] px-3 py-2.5 text-left ${selected === c.id ? 'bg-[#f4f6fb] before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-[#2563eb]' : 'hover:bg-[#fafafa]'}`}>
                  <span className="flex items-center gap-1.5">
                    <ChannelIcon kind={c.channel?.kind} className="size-4 shrink-0" />
                    <span className={`truncate text-[13.5px] ${c.unread ? 'font-semibold' : 'font-medium'}`}>{c.contact?.name ?? 'Contato'}</span>
                    {who ? <span className="shrink-0 truncate text-[12px] text-[#8e8e93]">› {who.name.split(' ')[0]}</span> : null}
                    {c.sla_alerted_at && c.status !== 'fechada' ? <span title="O prazo de resposta passou" className="shrink-0 rounded bg-[#fdecec] px-1 text-[10.5px] font-semibold text-[#c0392b]">Atrasada</span> : null}
                    <span className="ml-auto shrink-0 text-[11.5px] text-[#8e8e93]">{time(c.last_message_at)}</span>
                  </span>
                  <span className="mt-1 flex items-start gap-2">
                    <span className={`line-clamp-2 flex-1 text-[13px] leading-snug ${c.unread ? 'text-[#1c1c1e]' : 'text-[#636366]'}`}>{c.last_preview || '—'}</span>
                    {c.unread ? <span className="mt-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#2563eb] px-1 text-[10.5px] font-semibold text-white">{c.unread}</span> : null}
                  </span>
                  {c.tags.length ? (
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {c.tags.slice(0, 3).map(id => { const t = tagById.get(id); return t ? <span key={id} className="rounded-md px-1.5 py-0.5 text-[11px] font-medium" style={{ background: t.color + '22', color: t.color }}>{t.name}</span> : null })}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
          {visible.length && !tudoCarregado ? (
            <li className="p-3 text-center">
              <button type="button" onClick={() => void carregarMais()} disabled={carregando} className="text-[12.5px] text-[#636366] underline disabled:no-underline">
                {carregando ? 'Carregando…' : 'Mostrar mais conversas'}</button>
            </li>
          ) : null}
        </ul>
      </section>

      {current ? <Chat key={current.id} conversation={current} versao={versao} onChange={() => void atualizarConversa(current.id)} onBack={() => select(null)} members={members} memberOf={memberOf}
        showContact={showContact} onToggleContact={() => setShowContact(v => !v)} tags={tags} />
        : <div className="hidden flex-1 place-items-center text-[14px] text-[#8e8e93] md:grid">
          <span className="flex flex-col items-center gap-2"><IconMessageCircle className="size-8 text-[#c7c7cc]" stroke={1.5} />Escolha uma conversa.</span>
        </div>}
    </div>
  )
}
