'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { IconCheck, IconChevronDown, IconExternalLink, IconFolder, IconMail, IconPhone, IconPlus, IconStarFilled, IconUserCircle } from '@tabler/icons-react'
import { type ChannelKind } from '../../shared/rules'
import { deniedMessage, formatPhone, supabase, type Conversation, type Folder, type Prioridade, type Tag } from '../data'
import { type Linha } from './caixaDeEntrada'
import { Avatar, AvatarCanal, ChannelIcon, EscolherPastas, Popover, PRIORIDADES, PrioridadeIcone, prioridadeDe, type Member } from './pecas'
import type { MudancaConversa } from './Chat'

// Painel ao lado do chat: o contato (dados, total gasto, etiquetas), as propriedades da conversa (situação, prioridade,
// responsável, equipe, pastas) e o histórico (compras e negócios).

type Compra = { product: string | null; amount: number | null; status: string; occurred_at: string; provider: string | null }
type Negocio = { id: string; title: string; value: number | null; stage: { name: string; kind: string } | null }
type Resumo = { total: number; open: number; channels: ChannelKind[]; spent: number; rating: { avg: number; count: number } | null; deals: Negocio[]; purchases: Compra[]; team: string | null }

const reais = (v: number, casas = 2) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: casas, maximumFractionDigits: casas })
const SITUACOES: { id: Conversation['status']; label: string; cor: string }[] = [
  { id: 'aberta', label: 'Aberta', cor: '#2563eb' }, { id: 'pendente', label: 'Aguardando cliente', cor: '#d97706' }, { id: 'fechada', label: 'Encerrada', cor: '#16a34a' },
]
const COMPRA: Record<string, { label: string; cls: string }> = {
  aprovada: { label: 'Paga', cls: 'border-[#cdebd6] bg-[#f1faf3] text-[#166534]' }, reembolsada: { label: 'Reembolsada', cls: 'border-[#ececef] bg-[#f4f4f5] text-[#636366]' },
  pendente: { label: 'Pendente', cls: 'border-[#f6dfb8] bg-[#fff8ee] text-[#9a5b00]' }, cancelada: { label: 'Cancelada', cls: 'border-[#ececef] bg-[#f4f4f5] text-[#636366]' },
}

function Cartao({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-[#ececef] bg-white ${className}`}>{children}</section>
}
function Secao({ titulo, n, children }: { titulo: string; n?: number; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <Cartao>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-11 w-full items-center gap-1.5 px-4 text-[13.5px] font-medium text-[#1c1c1e]">
        {titulo}{n ? <span className="text-[#8e8e93]">{n}</span> : null}<IconChevronDown className={`ml-auto size-4 text-[#8e8e93] transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open ? <div className="px-3 pb-3">{children}</div> : null}
    </Cartao>
  )
}
/** Uma linha "rótulo: valor" das propriedades; o valor pode ser um menu nativo por cima (escolha sem sair da tela). */
function Propriedade({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="grid min-h-8 grid-cols-[104px_1fr] items-center gap-2 text-[13px]">
      <span className="text-[#636366]">{rotulo}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
function Escolha({ valor, rotulo, opcoes, onMudar, children }: { valor: string; rotulo: string; opcoes: { id: string; label: string }[]; onMudar: (v: string) => void; children: ReactNode }) {
  return (
    <label className="relative -mx-1.5 flex h-8 cursor-pointer items-center gap-2 rounded-lg px-1.5 hover:bg-[#f4f4f5]">
      {children}
      <select value={valor} onChange={e => onMudar(e.target.value)} aria-label={rotulo} className="absolute inset-0 cursor-pointer opacity-0">
        {opcoes.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}

export function ContactPanel({ conversation: c, tags, members, memberOf, onUpdate, onChanged, pastas, onMarcarPasta, onCriarPasta }: {
  conversation: Linha; tags: Tag[]; members: Member[]; memberOf: (id: string | null) => Member | null; onUpdate: (m: MudancaConversa) => Promise<void>; onChanged: () => void
  pastas: Folder[]; onMarcarPasta: (pasta: string, dentro: boolean) => void; onCriarPasta: (nome: string) => Promise<Folder | null>
}) {
  const { orgId } = useAuth()
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [mine, setMine] = useState<string[]>(c.tags)
  const [message, setMessage] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([
      supabase().from('conversations').select('id, status, channel:channels(kind)').eq('contact_id', c.contact_id),
      supabase().from('contact_tags').select('tag_id').eq('contact_id', c.contact_id),
      supabase().from('purchases').select('product, amount, status, occurred_at, provider').eq('contact_id', c.contact_id).order('occurred_at', { ascending: false }).limit(50),
      supabase().from('deals').select('id, title, value, stage:pipeline_stages(name, kind)').eq('contact_id', c.contact_id).order('created_at', { ascending: false }).limit(10),
      supabase().from('ratings').select('score').eq('contact_id', c.contact_id).limit(200),
      c.team_id ? supabase().from('teams').select('name').eq('id', c.team_id).maybeSingle() : Promise.resolve({ data: null }),
    ]).then(([cv, ct, pu, dl, rt, tm]) => {
      const scores = ((rt.data ?? []) as { score: number }[]).map(r => r.score)
      const convs = (cv.data ?? []) as unknown as { id: string; status: string; channel: { kind: ChannelKind } | null }[]
      const purchases = (pu.data ?? []) as Compra[]
      if (!live) return
      setResumo({
        total: convs.length, open: convs.filter(x => x.status !== 'fechada').length, purchases, deals: (dl.data ?? []) as unknown as Negocio[],
        rating: scores.length ? { avg: scores.reduce((a, b) => a + b, 0) / scores.length, count: scores.length } : null,
        spent: purchases.filter(p => p.status === 'aprovada').reduce((t, p) => t + Number(p.amount ?? 0), 0),
        channels: [...new Set(convs.map(x => x.channel?.kind).filter(Boolean) as ChannelKind[])], team: (tm.data as { name: string } | null)?.name ?? null,
      })
      setMine((ct.data ?? []).map(r => r.tag_id as string))
    })
    return () => { live = false }
  }, [c.contact_id, c.team_id, c.last_message_at])

  async function toggle(tag: Tag) {
    const has = mine.includes(tag.id)
    const { error } = has
      ? await supabase().from('contact_tags').delete().eq('contact_id', c.contact_id).eq('tag_id', tag.id)
      : await supabase().from('contact_tags').insert({ workspace_id: orgId, contact_id: c.contact_id, tag_id: tag.id })
    setMessage(error ? deniedMessage(error, 'Não foi possível mudar a etiqueta.') : null)
    if (!error) { setMine(has ? mine.filter(t => t !== tag.id) : [...mine, tag.id]); onChanged() }
  }
  const name = c.contact?.name ?? 'Contato'
  const responsavel = memberOf(c.assignee)
  const situacao = SITUACOES.find(s => s.id === c.status) ?? SITUACOES[0]
  const minhasPastas = pastas.filter(p => c.folders.includes(p.id))
  return (
    <aside aria-label="Contato" className="hidden w-[320px] shrink-0 flex-col gap-1.5 overflow-y-auto xl:flex">
      <Cartao className="p-4">
        <div className="flex items-start gap-3">
          <AvatarCanal name={name} kind={c.channel?.kind} size="size-10" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-[#1c1c1e]">{name}</p>
            <p className="text-[12.5px] text-[#636366]">{resumo ? `${reais(resumo.spent)} gastos` : '—'}</p>
          </div>
          <Link href={`/crm/contatos/${c.contact_id}`} title="Abrir ficha do contato" aria-label="Abrir ficha do contato" className="grid size-7 place-items-center rounded-lg text-[#636366] hover:bg-[#f2f2f4]"><IconExternalLink className="size-4" /></Link>
        </div>
        <ul className="mt-3 grid gap-2 text-[13px] text-[#1c1c1e]">
          <li className="flex items-center gap-2.5"><IconMail className="size-4 shrink-0 text-[#8e8e93]" /><span className="truncate">{c.contact?.email ?? <span className="text-[#aeaeb2]">Sem e-mail</span>}</span></li>
          <li className="flex items-center gap-2.5"><IconPhone className="size-4 shrink-0 text-[#8e8e93]" />{c.contact?.phone ? formatPhone(c.contact.phone) : <span className="text-[#aeaeb2]">Sem telefone</span>}</li>
          <li className="flex items-center gap-2.5 text-[#636366]">
            <span className="flex gap-1">{(resumo?.channels ?? []).map(k => <ChannelIcon key={k} kind={k} />)}</span>
            {resumo ? `${resumo.total} ${resumo.total === 1 ? 'conversa' : 'conversas'}${resumo.open > 1 ? ` · ${resumo.open} em aberto` : ''}` : ''}
            {resumo?.rating ? <span className="ml-auto inline-flex items-center gap-0.5 text-[12px]"><IconStarFilled className="size-3 text-[#f59e0b]" />{resumo.rating.avg.toFixed(1)}</span> : null}
          </li>
        </ul>
        {message ? <p role="alert" className="mt-3 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[12px] text-[#8a2b2b]">{message}</p> : null}

        <div className="mt-3 grid gap-0.5 border-t border-[#f0f0f2] pt-3">
          <Propriedade rotulo="Etiquetas">
            <div className="flex flex-wrap items-center gap-1 py-1">
              {tags.filter(t => mine.includes(t.id)).map(t => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-md border border-[#ececef] px-1.5 py-0.5 text-[12px]"><span className="size-1.5 rounded-full" style={{ background: t.color }} />{t.name}</span>
              ))}
              <Popover label="Etiquetas do contato" align="right" trigger={abrir => (
                <button type="button" onClick={abrir} aria-label="Mudar etiquetas" title="Etiquetas" className="grid size-6 place-items-center rounded-md border border-[#ececef] text-[#636366] hover:bg-[#f4f4f5]"><IconPlus className="size-3.5" /></button>
              )}>
                {() => (
                  <div>
                    {!tags.length ? <p className="px-2 py-1 text-[12.5px] text-[#8e8e93]">Crie etiquetas em <Link href="/atendimento/configuracoes" className="underline">Configurações</Link>.</p> : null}
                    {tags.map(t => (
                      <button key={t.id} type="button" role="menuitemcheckbox" aria-checked={mine.includes(t.id)} onClick={() => void toggle(t)} className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-[#f2f2f4]">
                        <span className="size-2 rounded-full" style={{ background: t.color }} /><span className="flex-1 truncate">{t.name}</span>{mine.includes(t.id) ? <IconCheck className="size-4" /> : null}
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
            </div>
          </Propriedade>
        </div>
      </Cartao>

      <Cartao className="px-4 py-3">
        <div className="grid gap-0.5">
          <Propriedade rotulo="Situação">
            <Escolha valor={c.status} rotulo="Situação" opcoes={SITUACOES} onMudar={v => void onUpdate({ status: v as Conversation['status'] })}>
              <span className="size-2.5 rounded-full" style={{ background: situacao.cor }} />{situacao.label}
            </Escolha>
          </Propriedade>
          <Propriedade rotulo="Prioridade">
            <Escolha valor={c.priority} rotulo="Prioridade" opcoes={PRIORIDADES} onMudar={v => void onUpdate({ priority: v as Prioridade })}>
              <PrioridadeIcone p={c.priority} />{prioridadeDe(c.priority).label}
            </Escolha>
          </Propriedade>
          <Propriedade rotulo="Responsável">
            <Escolha valor={c.assignee ?? ''} rotulo="Responsável" opcoes={[{ id: '', label: 'Ninguém' }, ...members.map(m => ({ id: m.id, label: m.name }))]} onMudar={v => void onUpdate({ assignee: v || null })}>
              {responsavel ? <Avatar name={responsavel.name} image={responsavel.image} size="size-5" /> : <IconUserCircle className="size-5 text-[#aeaeb2]" stroke={1.5} />}
              <span className="truncate">{responsavel?.name ?? 'Ninguém'}</span>
            </Escolha>
          </Propriedade>
          <Propriedade rotulo="Equipe">
            <span className="flex h-8 items-center gap-2">{resumo?.team ? <><span className="grid size-5 place-items-center rounded-md bg-[#16a34a] text-[10px] font-bold text-white">{resumo.team[0]!.toUpperCase()}</span>{resumo.team}</> : <span className="text-[#aeaeb2]">Nenhuma</span>}</span>
          </Propriedade>
          <Propriedade rotulo="Pastas">
            <div className="flex flex-wrap items-center gap-1 py-1">
              {minhasPastas.map(p => <span key={p.id} className="inline-flex items-center gap-1 rounded-md bg-[#f4f4f5] px-1.5 py-0.5 text-[12px] text-[#3a3a3c]"><IconFolder className="size-3" style={{ color: p.color }} />{p.name}</span>)}
              <Popover label="Pastas da conversa" align="right" trigger={abrir => (
                <button type="button" onClick={abrir} aria-label="Pôr em pasta" title="Pastas (só você vê)" className="grid size-6 place-items-center rounded-md border border-[#ececef] text-[#636366] hover:bg-[#f4f4f5]"><IconPlus className="size-3.5" /></button>
              )}>
                {() => <EscolherPastas pastas={pastas} marcadas={c.folders} onMarcar={onMarcarPasta} onCriar={onCriarPasta} />}
              </Popover>
            </div>
          </Propriedade>
          <Propriedade rotulo="Conversa"><span className="tabular-nums text-[#636366]">#{c.number}</span></Propriedade>
        </div>
      </Cartao>

      {resumo?.purchases.length ? (
        <Secao titulo="Compras" n={resumo.purchases.length}>
          <ul className="grid gap-1.5">
            {resumo.purchases.slice(0, 6).map((p, i) => {
              const st = COMPRA[p.status] ?? { label: p.status, cls: 'border-[#ececef] bg-[#f4f4f5] text-[#636366]' }
              return (
                <li key={i} className="rounded-lg bg-[#f7f7f8] px-3 py-2">
                  <p className="flex items-baseline gap-2 text-[13px]"><b className="min-w-0 flex-1 truncate font-medium">{p.product ?? 'Compra'}</b>
                    <span className="shrink-0 text-[12px] text-[#8e8e93]">{new Date(p.occurred_at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '')}</span></p>
                  <p className="mt-1 flex items-center gap-1.5">
                    <span className={`rounded-full border px-2 py-[1px] text-[11px] font-medium ${st.cls}`}>{st.label}</span>
                    {p.provider ? <span className="rounded-full border border-[#ececef] bg-white px-2 py-[1px] text-[11px] text-[#636366]">{p.provider}</span> : null}
                    {p.amount !== null ? <span className="ml-auto text-[12.5px] tabular-nums">{reais(Number(p.amount))}</span> : null}
                  </p>
                </li>
              )
            })}
          </ul>
        </Secao>
      ) : null}

      <Secao titulo="Negócios" n={resumo?.deals.length}>
        {(resumo?.deals ?? []).map(d => (
          <Link key={d.id} href={`/crm/negocios?negocio=${d.id}`} className="flex items-baseline gap-2 rounded-lg px-1 py-1 text-[13px] hover:bg-[#f4f4f5]">
            <span className="min-w-0 flex-1 truncate">{d.title}</span>
            {d.value !== null ? <span className="text-[12px] tabular-nums text-[#636366]">{reais(Number(d.value), 0)}</span> : null}
            <span className="text-[12px] text-[#8e8e93]">{d.stage?.name}</span>
          </Link>
        ))}
        {!resumo?.deals.length ? <p className="px-1 text-[12.5px] text-[#8e8e93]">Nenhum negócio. <Link href="/crm/negocios" className="underline">Abrir funil</Link></p> : null}
      </Secao>
    </aside>
  )
}
