'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAuth } from '@clerk/nextjs'
import {
  IconArrowLeft, IconCheck, IconChevronDown, IconChevronUp, IconLayoutSidebarRight, IconLayoutSidebarRightFilled, IconLink, IconNotes, IconPaperclip, IconRotate, IconSparkles,
} from '@tabler/icons-react'
import { canReply, CHANNEL_LABEL, replyTimeLeft, type ChannelKind } from '../../shared/rules'
import { deniedMessage, post, supabase, type Conversation, type Folder, type Message, type Note, type QuickReply, type Tag } from '../data'
import {
  chaveDoItem, colocarMensagem, juntarAnteriores, linhaDoTempo, PAGINA_MENSAGENS, trocarRecentes, type Item, type Linha,
} from './caixaDeEntrada'
import { type Member, STATUS_ICON, Avatar, AvatarCanal, Popover, foraDeCampo } from './pecas'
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

/** Data longa para o cabeçalho de cada mensagem ("28 jul, 09:21"). */
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace('.', '')

export type MudancaConversa = Partial<Pick<Conversation, 'status' | 'assignee' | 'priority'>>

export function Chat({ conversation: c, versao, onChange, onBack, members, memberOf, showContact, onToggleContact, tags, anterior, proxima, pastas, onMarcarPasta, onCriarPasta }: {
  conversation: Linha; versao: number; onChange: () => void; onBack: () => void; members: Member[]; memberOf: (id: string | null) => Member | null
  showContact: boolean; onToggleContact: () => void; tags: Tag[]; anterior: (() => void) | null; proxima: (() => void) | null
  pastas: Folder[]; onMarcarPasta: (pasta: string, dentro: boolean) => void; onCriarPasta: (nome: string) => Promise<Folder | null>
}) {
  const { orgId, userId } = useAuth()
  const [items, setItems] = useState<Item[] | null>(null)
  /** Data da mensagem mais antiga carregada; null quando a conversa inteira já está na tela. */
  const [inicio, setInicio] = useState<string | null>(null)
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false)
  const [quick, setQuick] = useState<QuickReply[]>([])
  const [text, setText] = useState('')
  const [noteMode, setNoteMode] = useState(false)
  /** A caixa de resposta começa fechada (uma pílula no rodapé) e abre ao clicar ou com R (responder) e N (nota). */
  const [escrevendo, setEscrevendo] = useState(false)
  const [sending, setSending] = useState(false)
  const [aiBusy, setAiBusy] = useState<'sugerir' | 'resumir' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const rolagem = useRef<HTMLDivElement>(null)
  const campo = useRef<HTMLTextAreaElement>(null)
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

  const canal = { kind, provider: c.channel?.provider }
  const open = canReply(canal, c.last_inbound_at)
  const left = replyTimeLeft(canal, c.last_inbound_at)
  const suggestions = !noteMode && text.startsWith('/') ? quick.filter(q => q.shortcut.startsWith(text.slice(1).toLowerCase())).slice(0, 6) : []

  /** Abre a caixa de resposta (ou de nota) e põe o cursor nela. */
  const abrir = useCallback((nota: boolean) => {
    setNoteMode(nota); setEscrevendo(true)
    requestAnimationFrame(() => campo.current?.focus())
  }, [])
  // Atalhos: R ou Enter responde, N escreve nota interna (fora de um campo de texto).
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !foraDeCampo(e)) return
      if (e.key === 'r' || e.key === 'R') { e.preventDefault(); abrir(!open) }
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); abrir(true) }
      // Enter responde, como R, a não ser sobre um botão ou link (aí o Enter é deles).
      if (e.key === 'Enter' && !(e.target as HTMLElement | null)?.closest('button, a')) { e.preventDefault(); abrir(false) }
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [abrir, open])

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
  async function update(fields: MudancaConversa) {
    const { error: e } = await supabase().from('conversations').update(fields).eq('id', c.id)
    if (e) setError(deniedMessage(e, 'Não foi possível atualizar a conversa.')); else onChange()
  }

  const botaoTopo = 'grid size-7 place-items-center rounded-lg text-[#636366] hover:bg-[#f2f2f4] disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <>
      <section aria-label="Conversa" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#ececef] bg-white">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-[#f0f0f2] px-2">
          <button type="button" onClick={onBack} className={`${botaoTopo} md:hidden`} aria-label="Voltar"><IconArrowLeft className="size-4" /></button>
          <span className="hidden items-center rounded-lg border border-[#ececef] md:flex">
            <button type="button" onClick={anterior ?? undefined} disabled={!anterior} className={botaoTopo} title="Conversa anterior" aria-label="Conversa anterior"><IconChevronUp className="size-4" /></button>
            <button type="button" onClick={proxima ?? undefined} disabled={!proxima} className={botaoTopo} title="Próxima conversa" aria-label="Próxima conversa"><IconChevronDown className="size-4" /></button>
          </span>
          <p className="ml-1.5 flex min-w-0 items-center gap-1.5 text-[13.5px]">
            <span className="truncate font-semibold text-[#1c1c1e]">{contactName}</span>
            <span className="text-[#c7c7cc]">›</span>
            <span className="truncate text-[#636366]">{CHANNEL_LABEL[kind]} · {c.channel?.name}</span>
          </p>
          <span className="flex-1" />
          <button type="button" title="Copiar link da conversa" aria-label="Copiar link da conversa"
            onClick={() => { void navigator.clipboard?.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
            className="hidden h-7 items-center gap-1 rounded-lg border border-[#ececef] px-2 text-[12.5px] tabular-nums text-[#3a3a3c] hover:bg-[#f7f7f8] sm:inline-flex">
            {copied ? <IconCheck className="size-3.5" /> : <IconLink className="size-3.5 text-[#8e8e93]" />}#{c.number}
          </button>
          <SituacaoBotao status={c.status} onMudar={status => void update({ status })} />
          <button type="button" onClick={onToggleContact} aria-pressed={showContact} aria-label="Mostrar ou ocultar o contato" title="Contato"
            className={`${botaoTopo} hidden xl:grid`}>{showContact ? <IconLayoutSidebarRightFilled className="size-4" /> : <IconLayoutSidebarRight className="size-4" />}</button>
        </header>

        <div ref={rolagem} className="min-h-0 flex-1 overflow-y-auto px-3 pb-28 pt-5 md:px-8"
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
              <li key={'n' + item.note.id} className="ml-10 rounded-xl border border-[#f1e3a6] bg-[#fffbea] px-4 py-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-[12px] text-[#7a6400]"><IconNotes className="size-3.5" /><b className="font-semibold">Nota interna</b> · {memberOf(item.note.author)?.name ?? 'Equipe'}<span className="ml-auto">{quando(item.note.created_at)}</span></p>
                <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[#4a3d00]">{item.note.body}</p>
              </li>
            ) : <Cartao key={item.message!.id} m={item.message!} contato={contactName} canal={CHANNEL_LABEL[kind]} kind={kind} agente={memberOf(item.message!.sent_by)} />)}
          </ol>
        </div>

        {/* ---------- resposta: uma pílula que abre ---------- */}
        <footer className="pointer-events-none relative -mt-24 px-3 pb-3 md:px-8">
          <div className="pointer-events-auto mx-auto max-w-[720px]">
            {error ? <p role="alert" className="mb-2 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[13px] text-[#8a2b2b] shadow-sm">{error}</p> : null}
            {!escrevendo ? (
              <div className="flex justify-center">
                <button type="button" onClick={() => abrir(!open)}
                  className="flex h-11 w-full max-w-[380px] items-center gap-2 rounded-full border border-[#e5e5ea] bg-white pl-5 pr-2 text-[14px] text-[#8e8e93] shadow-[0_6px_20px_rgba(0,0,0,0.08)] hover:border-[#d1d1d6]">
                  <span className="flex-1 truncate text-left">{open ? `Responder ${contactName.split(' ')[0]}` : 'Janela fechada · escrever nota'}</span>
                  {open ? <kbd title="Responder" className="grid size-6 place-items-center rounded-md border border-[#e5e5ea] text-[11px] font-medium text-[#636366]">R</kbd> : null}
                  <kbd title="Nota interna" className="grid size-6 place-items-center rounded-md border border-[#e5e5ea] text-[11px] font-medium text-[#636366]">N</kbd>
                </button>
              </div>
            ) : (
              <>
                {!open && !noteMode ? (
                  <p className="mb-2 rounded-lg bg-[#fff7e6] px-3 py-2 text-[13px] text-[#8a5a00] shadow-sm">
                    A janela de 24 horas fechou: pela regra da Meta, só dá para responder com um modelo aprovado (em Automações › WhatsApp). Você ainda pode deixar notas internas.
                  </p>
                ) : null}
                {suggestions.length ? (
                  <ul className="mb-2 overflow-hidden rounded-xl border border-[#e5e5ea] bg-white shadow-sm">
                    {suggestions.map(q => (
                      <li key={q.id}><button type="button" onClick={() => setText(q.body)} className="block w-full px-3 py-2 text-left text-[13px] hover:bg-[#f2f2f4]">
                        <b>/{q.shortcut}</b> <span className="text-[#636366]">{q.body.slice(0, 90)}</span>
                      </button></li>
                    ))}
                  </ul>
                ) : null}
                <div className={`rounded-2xl border shadow-[0_8px_28px_rgba(0,0,0,0.10)] ${noteMode ? 'border-[#f1e3a6] bg-[#fffbea]' : 'border-[#e5e5ea] bg-white focus-within:border-[#c7c7cc]'}`}>
                  <div className="flex items-center gap-1 px-2 pt-1.5">
                    <div role="group" aria-label="Tipo" className="flex text-[12px]">
                      <button type="button" aria-pressed={!noteMode} onClick={() => abrir(false)} className={`rounded-md px-2 py-1 ${!noteMode ? 'bg-[#f2f2f4] font-medium' : 'text-[#8e8e93]'}`}>Responder</button>
                      <button type="button" aria-pressed={noteMode} onClick={() => abrir(true)} className={`rounded-md px-2 py-1 ${noteMode ? 'bg-[#fff1b8] font-medium text-[#5c4a00]' : 'text-[#8e8e93]'}`}>Nota interna</button>
                    </div>
                    <span className="ml-auto flex items-center gap-1">
                      {!noteMode && left ? <span className="mr-1 hidden text-[11.5px] text-[#8e8e93] sm:inline">Janela da Meta fecha em {left}</span> : null}
                      <button type="button" disabled={!!aiBusy || (!open && !noteMode)} onClick={() => void askAi('sugerir')} title="A IA escreve uma resposta para você revisar"
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-[#6d28d9] hover:bg-[#f3efff] disabled:opacity-40"><IconSparkles className="size-3.5" />{aiBusy === 'sugerir' ? 'Pensando…' : 'Sugerir'}</button>
                      <button type="button" disabled={!!aiBusy} onClick={() => void askAi('resumir')} title="Resumo da conversa como nota interna"
                        className="rounded-md px-1.5 py-1 text-[12px] text-[#6d28d9] hover:bg-[#f3efff] disabled:opacity-40">{aiBusy === 'resumir' ? 'Resumindo…' : 'Resumir'}</button>
                    </span>
                  </div>
                  <textarea ref={campo} value={text} onChange={e => setText(e.target.value)} rows={3} disabled={!open && !noteMode}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() }
                      if (e.key === 'Escape' && !text.trim()) { e.preventDefault(); setEscrevendo(false) }
                    }}
                    placeholder={noteMode ? 'Nota só para a equipe…' : open ? `Responder ${contactName.split(' ')[0]}… ("/" abre as respostas rápidas)` : 'Janela fechada'}
                    aria-label={noteMode ? 'Nota interna' : 'Resposta'} className="block w-full resize-none bg-transparent px-3 py-1.5 text-[14px] outline-none disabled:cursor-not-allowed" />
                  <div className="flex items-center justify-end gap-2 px-2 pb-2">
                    {!noteMode ? <label title="Enviar arquivo (até 4 MB); o texto vai como legenda" className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-[12.5px] text-[#636366] hover:bg-[#f2f2f4] ${!open || sending ? 'pointer-events-none opacity-40' : ''}`}>
                      <IconPaperclip className="size-4" />Arquivo
                      <input type="file" className="sr-only" disabled={!open || sending} accept="image/jpeg,image/png,video/mp4,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip"
                        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void sendFile(f) }} />
                    </label> : null}
                    <button type="button" onClick={() => setEscrevendo(false)} className="mr-auto h-8 rounded-lg px-2 text-[12.5px] text-[#8e8e93] hover:bg-[#f2f2f4]">Fechar</button>
                    <button type="button" onClick={() => void submit()} disabled={sending || !text.trim() || (!open && !noteMode)}
                      className="h-8 rounded-lg bg-[#111] px-4 text-[13px] font-medium text-white disabled:opacity-35">{sending ? 'Enviando…' : noteMode ? 'Salvar nota' : 'Enviar'}</button>
                  </div>
                </div>
              </>
            )}
          </div>
        </footer>
      </section>
      {showContact ? <ContactPanel conversation={c} tags={tags} members={members} memberOf={memberOf} onUpdate={update} onChanged={onChange}
        pastas={pastas} onMarcarPasta={onMarcarPasta} onCriarPasta={onCriarPasta} /> : null}
    </>
  )
}

/** Encerrar (ou Reabrir) com um menu ao lado para "Aguardando cliente". */
function SituacaoBotao({ status, onMudar }: { status: Conversation['status']; onMudar: (s: Conversation['status']) => void }) {
  const fechada = status === 'fechada'
  return (
    <span className="flex h-7 items-stretch overflow-hidden rounded-lg border border-[#e5e5ea] text-[12.5px] font-medium text-[#1c1c1e]">
      <button type="button" onClick={() => onMudar(fechada ? 'aberta' : 'fechada')} className="inline-flex items-center gap-1 px-2.5 hover:bg-[#f7f7f8]">
        {fechada ? <><IconRotate className="size-3.5" />Reabrir</> : <><IconCheck className="size-3.5" />Encerrar</>}
      </button>
      <Popover label="Situação da conversa" align="right" trigger={abrir => (
        <button type="button" onClick={abrir} aria-label="Mais situações" className="grid w-7 place-items-center border-l border-[#e5e5ea] hover:bg-[#f7f7f8]"><IconChevronDown className="size-3.5 text-[#8e8e93]" /></button>
      )}>
        {fechar => ([['aberta', 'Aberta'], ['pendente', 'Aguardando cliente'], ['fechada', 'Encerrada']] as const).map(([id, label]) => (
          <button key={id} type="button" onClick={() => { onMudar(id); fechar() }} className="flex h-8 w-full items-center justify-between rounded-lg px-2 text-left font-normal hover:bg-[#f2f2f4]">
            {label}{status === id ? <IconCheck className="size-4" /> : null}
          </button>
        ))}
      </Popover>
    </span>
  )
}

/** Uma mensagem como cartão: a do cliente em branco, a da equipe em cinza e recuada. */
function Cartao({ m, contato, canal, kind, agente }: { m: Message; contato: string; canal: string; kind: ChannelKind; agente: Member | null }) {
  const out = m.direction === 'saida'
  const media = m.media_path ? `/api/crm/midia/${m.id}` : null
  const quem = out ? agente?.name ?? (m.sent_by ? 'Equipe' : 'Automação') : contato
  return (
    <li className={`rounded-xl border px-4 py-3 ${out ? 'ml-10 border-[#ececef] bg-[#f7f7f8]' : 'mr-10 border-[#ececef] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]'}`}>
      <div className="mb-1.5 flex items-start gap-2.5">
        {out ? <Avatar name={quem} image={agente?.image} size="size-8" /> : <AvatarCanal name={quem} kind={kind} size="size-8" />}
        <div className="min-w-0 flex-1 leading-tight">
          <p className="flex items-center gap-1.5 text-[13.5px]"><b className="truncate font-semibold text-[#1c1c1e]">{quem}</b>
            <span className="ml-auto shrink-0 text-[12px] text-[#8e8e93]">{quando(m.created_at)}</span>
            {out ? <span className={`shrink-0 text-[12px] ${m.status === 'lida' ? 'text-[#2563eb]' : m.status === 'falhou' ? 'font-bold text-[#c0392b]' : 'text-[#8e8e93]'}`} title={m.error ?? m.status}>{STATUS_ICON[m.status]}</span> : null}
          </p>
          <p className="mt-0.5 text-[12px] text-[#8e8e93]">{out ? `Para ${contato}` : `Pelo ${canal}`}</p>
        </div>
      </div>
      <div className="pl-[42px] text-[14px] leading-relaxed text-[#1c1c1e]">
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
