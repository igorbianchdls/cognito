'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import {
  IconPaperclip, IconSparkles, IconCheck, IconChevronDown, IconCopy, IconHash, IconLayoutSidebarRight, IconNotes, IconUserCircle,
} from '@tabler/icons-react'
import { windowLeft, windowOpen } from '../../shared/rules'
import { deniedMessage, post, supabase, time, type Conversation, type Message, type Note, type QuickReply, type Tag } from '../data'
import {
  chaveDoItem, colocarMensagem, juntarAnteriores, linhaDoTempo, PAGINA_MENSAGENS, trocarRecentes, type Item, type Linha,
} from './caixaDeEntrada'
import { type Member, STATUS_ICON, ChannelIcon, Avatar, Menu } from './pecas'
import { ContactPanel } from './PainelContato'

// O chat da conversa aberta: mensagens com paginação para trás, tempo real, notas internas, respostas rápidas e envio.

const SELECT_MENSAGEM = 'id, direction, kind, body, media_path, media_mime, media_name, status, error, sent_by, created_at'

/** As mensagens mais recentes (uma página) e as notas do mesmo período. `desde` null: a conversa inteira veio. */
async function buscarRecentes(conversa: string) {
  const m = await supabase().from('messages').select(SELECT_MENSAGEM).eq('conversation_id', conversa)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGINA_MENSAGENS)
  if (m.error) throw new Error(m.error.message)
  const mensagens = ((m.data ?? []) as Message[]).reverse()
  const desde = mensagens.length === PAGINA_MENSAGENS ? mensagens[0].created_at : null
  let n = supabase().from('notes').select('id, body, author, created_at').eq('conversation_id', conversa).order('created_at')
  if (desde) n = n.gte('created_at', desde)
  const notas = (await n).data ?? []
  return { itens: linhaDoTempo(mensagens, notas as Note[]), desde }
}

/** Uma página de mensagens antes de `ate` (e as notas do mesmo trecho). */
async function buscarAnteriores(conversa: string, ate: string) {
  const m = await supabase().from('messages').select(SELECT_MENSAGEM).eq('conversation_id', conversa).lte('created_at', ate)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGINA_MENSAGENS)
  if (m.error) throw new Error(m.error.message)
  const mensagens = ((m.data ?? []) as Message[]).reverse()
  const desde = mensagens.length === PAGINA_MENSAGENS ? mensagens[0].created_at : null
  let n = supabase().from('notes').select('id, body, author, created_at').eq('conversation_id', conversa).lt('created_at', ate).order('created_at')
  if (desde) n = n.gte('created_at', desde)
  const notas = (await n).data ?? []
  return { itens: linhaDoTempo(mensagens, notas as Note[]), desde }
}

export function Chat({ conversation: c, versao, onChange, onBack, members, memberOf, showContact, onToggleContact, tags }: {
  conversation: Linha; versao: number; onChange: () => void; onBack: () => void; members: Member[]; memberOf: (id: string | null) => Member | null
  showContact: boolean; onToggleContact: () => void; tags: Tag[]
}) {
  const { orgId, userId } = useAuth()
  const [items, setItems] = useState<Item[] | null>(null)
  /** Data da mensagem mais antiga carregada; null quando a conversa inteira já está na tela. */
  const [inicio, setInicio] = useState<string | null>(null)
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false)
  const [quick, setQuick] = useState<QuickReply[]>([])
  const [text, setText] = useState('')
  const [noteMode, setNoteMode] = useState(false)
  const [sending, setSending] = useState(false)
  const [aiBusy, setAiBusy] = useState<'sugerir' | 'resumir' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const rolagem = useRef<HTMLDivElement>(null)
  /** Distância até o fim antes de entrar uma página antiga (para a tela não pular). */
  const manter = useRef<number | null>(null)
  const pertoDoFim = useRef(true)
  const ultimo = useRef<string | null>(null)
  const kind = c.channel?.kind ?? 'teste'
  const contactName = c.contact?.name ?? 'Contato'

  /** Busca de novo as mensagens recentes (depois de enviar, ou quando a conexão volta); as antigas já carregadas ficam. */
  const recarregar = useCallback(async (primeira = false) => {
    const r = await buscarRecentes(c.id).catch(() => null)
    if (!r) return
    setItems(atual => (primeira || !atual ? r.itens : trocarRecentes(atual, r.itens, r.desde)))
    if (primeira) setInicio(r.desde)
  }, [c.id])

  // Primeira carga e, depois, a cada volta da conexão (versao).
  const primeira = useRef(true)
  useEffect(() => { void recarregar(primeira.current); primeira.current = false }, [recarregar, versao])

  // Tempo real: mensagem nova ou status novo (enviada, entregue, lida) entra direto, sem buscar a conversa inteira.
  useEffect(() => {
    const db = supabase()
    const canal = db.channel('conversa:' + c.id)
      .on('postgres_changes', { event: '*', schema: 'crm', table: 'messages', filter: `conversation_id=eq.${c.id}` }, payload => {
        const m = payload.new as Message | undefined
        if (m?.id) setItems(atual => (atual ? colocarMensagem(atual, m) : atual))
      })
      .subscribe()
    return () => { void db.removeChannel(canal) }
  }, [c.id])

  async function carregarAnteriores() {
    if (!inicio || carregandoAnteriores || !items) return
    setCarregandoAnteriores(true)
    const r = await buscarAnteriores(c.id, inicio).catch(() => null)
    if (r) {
      const el = rolagem.current
      manter.current = el ? el.scrollHeight - el.scrollTop : null
      setItems(atual => juntarAnteriores(atual ?? [], r.itens)); setInicio(r.desde)
    }
    setCarregandoAnteriores(false)
  }

  // Página antiga entrou: a tela fica onde estava. Mensagem nova no fim: desce, se a pessoa já estava lá embaixo.
  useLayoutEffect(() => {
    const el = rolagem.current
    if (!el || !items) return
    if (manter.current !== null) { el.scrollTop = el.scrollHeight - manter.current; manter.current = null; return }
    const fim = items.length ? chaveDoItem(items[items.length - 1]) : null
    if (fim !== ultimo.current && (pertoDoFim.current || ultimo.current === null)) el.scrollTop = el.scrollHeight
    ultimo.current = fim
  }, [items])

  useEffect(() => {
    if (!orgId) return
    let live = true
    void supabase().from('quick_replies').select('id, shortcut, body').eq('workspace_id', orgId).order('shortcut').then(r => { if (live) setQuick((r.data ?? []) as QuickReply[]) })
    return () => { live = false }
  }, [orgId])
  // Opening the conversation marks it read (for people who can write; viewers just don't change it).
  useEffect(() => { if (c.unread) void supabase().from('conversations').update({ unread: 0 }).eq('id', c.id).then(() => undefined) }, [c.id, c.unread])

  const open = windowOpen(kind, c.last_inbound_at)
  const left = windowLeft(kind, c.last_inbound_at)
  const suggestions = !noteMode && text.startsWith('/') ? quick.filter(q => q.shortcut.startsWith(text.slice(1).toLowerCase())).slice(0, 6) : []
  const assignee = memberOf(c.assignee)

  async function submit() {
    const body = text.trim()
    if (!body || sending) return
    setSending(true); setError(null)
    try {
      if (noteMode) {
        const { error: e } = await supabase().from('notes').insert({ workspace_id: orgId, conversation_id: c.id, body, author: userId })
        if (e) throw new Error(deniedMessage(e, 'Não foi possível salvar a nota.'))
      } else {
        const result = await post<{ status: string; erro?: string }>(`/api/crm/conversas/${c.id}/mensagens`, { texto: body })
        if (result.status === 'falhou') setError(`Não foi enviada: ${result.erro ?? 'a Meta recusou.'}`)
      }
      setText('')
      pertoDoFim.current = true
      void recarregar()
      onChange()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }
  async function askAi(acao: 'sugerir' | 'resumir') {
    setAiBusy(acao); setError(null)
    const r = await fetch(`/api/crm/conversas/${c.id}/ia`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ acao }) }).catch(() => null)
    const data = await r?.json().catch(() => ({})) as { texto?: string; resumo?: string; erro?: string } | undefined
    setAiBusy(null)
    if (!r?.ok) return setError(data?.erro ?? 'A IA não respondeu.')
    if (acao === 'sugerir' && data?.texto) { setNoteMode(false); setText(data.texto) }
    if (acao === 'resumir' && data?.resumo) { setNoteMode(true); setText('Resumo (IA):\n' + data.resumo) }
  }
  async function sendFile(file: File) {
    if (file.size > 4 * 1024 * 1024) return setError('Arquivos até 4 MB.')
    setSending(true); setError(null)
    const form = new FormData(); form.set('arquivo', file); form.set('legenda', text.trim())
    const r = await fetch(`/api/crm/conversas/${c.id}/anexo`, { method: 'POST', body: form }).catch(() => null)
    const data = await r?.json().catch(() => ({})) as { status?: string; erro?: string } | undefined
    if (!r?.ok && r?.status !== 502) setError(data?.erro ?? 'Não foi possível enviar o arquivo.')
    else if (data?.status === 'falhou') setError(`Não foi enviado: ${data.erro ?? 'a Meta recusou.'}`)
    else setText('')
    setSending(false); pertoDoFim.current = true; void recarregar(); onChange()
  }
  async function update(fields: Partial<Pick<Conversation, 'status' | 'assignee'>>) {
    const { error: e } = await supabase().from('conversations').update(fields).eq('id', c.id)
    if (e) setError(deniedMessage(e, 'Não foi possível atualizar a conversa.')); else onChange()
  }

  return (
    <>
      <section aria-label="Conversa" className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 items-center gap-2 border-b border-[#ececef] px-3">
          <button type="button" onClick={onBack} className="rounded-md px-1.5 py-1 text-[14px] text-[#555] hover:bg-[#f2f2f4] md:hidden" aria-label="Voltar">←</button>
          <ChannelIcon kind={kind} />
          <span className="min-w-0 truncate text-[13.5px] font-semibold text-[#1c1c1e]" title={c.channel?.name}>{contactName}</span>
          <span className="flex-1" />
          <Menu label="Situação" value={c.status} options={[{ id: 'aberta', label: 'Aberta' }, { id: 'pendente', label: 'Aguardando cliente' }, { id: 'fechada', label: 'Encerrada' }]}
            onChange={v => update({ status: v as Conversation['status'] })} />
          <label className="relative hidden h-7 items-center gap-1.5 rounded-md bg-[#f2f2f4] pl-1 pr-6 text-[12px] font-medium hover:bg-[#e9e9ec] sm:inline-flex">
            {assignee ? <Avatar name={assignee.name} image={assignee.image} size="size-5" /> : <IconUserCircle className="size-5 text-[#8e8e93]" stroke={1.5} />}
            <span className="max-w-[110px] truncate">{assignee?.name ?? 'Sem responsável'}</span>
            <IconChevronDown className="pointer-events-none absolute right-1.5 size-3.5" />
            <select value={c.assignee ?? ''} onChange={e => update({ assignee: e.target.value || null })} aria-label="Responsável" className="absolute inset-0 cursor-pointer opacity-0">
              <option value="">Ninguém</option>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          {c.status === 'fechada'
            ? <button type="button" onClick={() => update({ status: 'aberta' })} className="h-7 rounded-md border border-[#f5d46b] bg-[#fff8db] px-2.5 text-[12px] font-medium text-[#7a5b00]">Reabrir</button>
            : <button type="button" onClick={() => update({ status: 'fechada' })} className="inline-flex h-7 items-center gap-1 rounded-md bg-[#111] px-2.5 text-[12px] font-medium text-white"><IconCheck className="size-3.5" />Encerrar</button>}
          <button type="button" title="Copiar link da conversa" aria-label="Copiar link da conversa" onClick={() => { void navigator.clipboard?.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
            className="hidden h-7 items-center gap-1 rounded-md px-1.5 text-[12px] text-[#636366] hover:bg-[#f2f2f4] sm:inline-flex">
            {copied ? <IconCheck className="size-4" /> : <IconCopy className="size-4" />}<IconHash className="size-3" />{c.id.slice(0, 4)}
          </button>
          <button type="button" onClick={onToggleContact} aria-pressed={showContact} aria-label="Mostrar ou ocultar o contato" title="Contato"
            className="hidden size-7 place-items-center rounded-md text-[#636366] hover:bg-[#f2f2f4] xl:grid"><IconLayoutSidebarRight className="size-4" /></button>
        </header>

        <div ref={rolagem} className="min-h-0 flex-1 overflow-y-auto bg-[#fafafb] px-3 py-5 md:px-6"
          onScroll={e => { const el = e.currentTarget; pertoDoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; if (el.scrollTop < 80) void carregarAnteriores() }}>
          {items === null ? <p className="text-center text-[13px] text-[#8e8e93]">Carregando…</p> : null}
          {items && inicio ? (
            <p className="mb-4 text-center">
              <button type="button" onClick={() => void carregarAnteriores()} disabled={carregandoAnteriores} className="text-[12.5px] text-[#636366] underline disabled:no-underline">
                {carregandoAnteriores ? 'Carregando…' : 'Carregar mensagens anteriores'}</button>
            </p>
          ) : null}
          <ol className="mx-auto flex max-w-[720px] flex-col gap-3">
            {(items ?? []).map(item => item.note ? (
              <li key={'n' + item.note.id} className="flex justify-center">
                <div className="max-w-[85%] rounded-xl border border-[#f1e3a6] bg-[#fff8db] px-3 py-2 text-[13px] text-[#5c4a00]">
                  <span className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold"><IconNotes className="size-3.5" />Nota interna · {memberOf(item.note.author)?.name ?? 'Equipe'} · {time(item.note.created_at)}</span>
                  <span className="whitespace-pre-wrap">{item.note.body}</span>
                </div>
              </li>
            ) : <Bubble key={item.message!.id} m={item.message!} contact={contactName} agent={memberOf(item.message!.sent_by)} />)}
          </ol>
        </div>

        <footer className="border-t border-[#ececef] bg-white p-3">
          {error ? <p role="alert" className="mb-2 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[13px] text-[#8a2b2b]">{error}</p> : null}
          {!open && !noteMode ? (
            <p className="mb-2 rounded-lg bg-[#fff7e6] px-3 py-2 text-[13px] text-[#8a5a00]">
              A janela de 24 horas fechou: pela regra da Meta, só dá para responder com um modelo aprovado (em Disparos). Você ainda pode deixar notas internas.
            </p>
          ) : null}
          {suggestions.length ? (
            <ul className="mb-2 overflow-hidden rounded-lg border border-[#e5e5ea]">
              {suggestions.map(q => (
                <li key={q.id}><button type="button" onClick={() => setText(q.body)} className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#f2f2f4]">
                  <b>/{q.shortcut}</b> <span className="text-[#636366]">{q.body.slice(0, 90)}</span>
                </button></li>
              ))}
            </ul>
          ) : null}
          <div className={`rounded-xl border ${noteMode ? 'border-[#f1e3a6] bg-[#fffbea]' : 'border-[#e5e5ea] focus-within:border-[#c7c7cc]'}`}>
            <div className="flex items-center gap-1 px-2 pt-1.5">
              <div role="group" aria-label="Tipo" className="flex text-[12px]">
                <button type="button" aria-pressed={!noteMode} onClick={() => setNoteMode(false)} className={`rounded-md px-2 py-1 ${!noteMode ? 'bg-[#f2f2f4] font-medium' : 'text-[#8e8e93]'}`}>Responder</button>
                <button type="button" aria-pressed={noteMode} onClick={() => setNoteMode(true)} className={`rounded-md px-2 py-1 ${noteMode ? 'bg-[#fff1b8] font-medium text-[#5c4a00]' : 'text-[#8e8e93]'}`}>Nota interna</button>
              </div>
              <span className="ml-auto flex items-center gap-1">
                {!noteMode && left ? <span className="mr-1 text-[11.5px] text-[#8e8e93]">Janela da Meta fecha em {left}</span> : null}
                <button type="button" disabled={!!aiBusy || (!open && !noteMode)} onClick={() => void askAi('sugerir')} title="A IA escreve uma resposta para você revisar"
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-[#6d28d9] hover:bg-[#f3efff] disabled:opacity-40"><IconSparkles className="size-3.5" />{aiBusy === 'sugerir' ? 'Pensando…' : 'Sugerir'}</button>
                <button type="button" disabled={!!aiBusy} onClick={() => void askAi('resumir')} title="Resumo da conversa como nota interna"
                  className="rounded-md px-1.5 py-1 text-[12px] text-[#6d28d9] hover:bg-[#f3efff] disabled:opacity-40">{aiBusy === 'resumir' ? 'Resumindo…' : 'Resumir'}</button>
              </span>
            </div>
            <textarea value={text} onChange={e => setText(e.target.value)} rows={2} disabled={!open && !noteMode}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() } }}
              placeholder={noteMode ? 'Nota só para a equipe…' : open ? `Responder ${contactName.split(' ')[0]}… ("/" abre as respostas rápidas)` : 'Janela fechada'}
              aria-label={noteMode ? 'Nota interna' : 'Resposta'} className="block w-full resize-none bg-transparent px-3 py-1.5 text-[14px] outline-none disabled:cursor-not-allowed" />
            <div className="flex items-center justify-end gap-2 px-2 pb-2">
              {!noteMode ? <label title="Enviar arquivo (até 4 MB); o texto vai como legenda" className={`mr-auto inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-[12.5px] text-[#636366] hover:bg-[#f2f2f4] ${!open || sending ? 'pointer-events-none opacity-40' : ''}`}>
                <IconPaperclip className="size-4" />Arquivo
                <input type="file" className="sr-only" disabled={!open || sending} accept="image/jpeg,image/png,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"
                  onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void sendFile(f) }} />
              </label> : null}
              <button type="button" onClick={() => void submit()} disabled={sending || !text.trim() || (!open && !noteMode)}
                className="h-8 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white disabled:opacity-35">{sending ? 'Enviando…' : noteMode ? 'Salvar nota' : 'Enviar'}</button>
            </div>
          </div>
        </footer>
      </section>
      {showContact ? <ContactPanel conversation={c} tags={tags} onChanged={onChange} /> : null}
    </>
  )
}

function Bubble({ m, contact, agent }: { m: Message; contact: string; agent: Member | null }) {
  const out = m.direction === 'saida'
  const media = m.media_path ? `/api/crm/midia/${m.id}` : null
  const who = out ? agent?.name ?? 'Equipe' : contact
  return (
    <li className={`flex items-end gap-2 ${out ? 'flex-row-reverse' : ''}`}>
      <Avatar name={who} image={out ? agent?.image : undefined} size="size-7" />
      <div className={`max-w-[78%] rounded-2xl border px-3.5 py-2.5 text-[14px] leading-relaxed ${out ? 'rounded-br-md border-[#e7e7ec] bg-[#f2f2f5]' : 'rounded-bl-md border-[#ececef] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]'}`}>
        <span className="mb-1 flex items-center gap-1.5 text-[11.5px] text-[#8e8e93]"><b className="font-medium text-[#3a3a3c]">{who}</b>{time(m.created_at)}
          {out ? <span className={m.status === 'lida' ? 'text-[#2563eb]' : m.status === 'falhou' ? 'font-bold text-[#c0392b]' : ''} title={m.error ?? m.status}>{STATUS_ICON[m.status]}</span> : null}
        </span>
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link behind a redirect */}
        {media && m.kind === 'imagem' ? <a href={media} target="_blank" rel="noreferrer"><img src={media} alt={m.body ?? 'Imagem'} className="mb-1 max-h-72 rounded-lg" /></a> : null}
        {media && m.kind === 'audio' ? <audio src={media} controls className="mb-1 max-w-full" /> : null}
        {media && m.kind === 'video' ? <video src={media} controls className="mb-1 max-h-72 rounded-lg" /> : null}
        {media && (m.kind === 'documento' || m.kind === 'outro' || m.kind === 'figurinha') ? <a href={media + '?baixar=1'} className="mb-1 block underline">📄 {m.media_name ?? 'Arquivo'}</a> : null}
        {!media && m.kind !== 'texto' && m.kind !== 'localizacao' && m.kind !== 'reacao' && m.kind !== 'outro' ? <span className="mb-1 block text-[12px] italic text-[#8e8e93]">Arquivo indisponível</span> : null}
        {m.kind === 'reacao' ? <span className="text-[13px] text-[#636366]">Reagiu {m.body}</span> : m.body ? <span className="whitespace-pre-wrap break-words">{m.body}</span> : null}
        {m.status === 'falhou' && m.error ? <span className="mt-1 block text-[12px] text-[#c0392b]">Não enviada: {m.error}</span> : null}
      </div>
    </li>
  )
}
