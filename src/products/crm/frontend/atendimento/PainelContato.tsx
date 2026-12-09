'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@clerk/nextjs'
import { IconAddressBook, IconCheck, IconChevronDown, IconCopy, IconPhone, IconTag, IconUsers } from '@tabler/icons-react'
import { CHANNEL_LABEL, type ChannelKind } from '../../shared/rules'
import { deniedMessage, formatPhone, supabase, type Tag } from '../data'
import { type Linha } from './caixaDeEntrada'
import { SITUACAO, ChannelIcon, initials } from './pecas'

// Painel do contato ao lado do chat: dados, etiquetas, histórico e números.

function Stat({ label, value, tone }: { label: string; value: string | number; tone: 'green' | 'blue' | 'orange' | 'red' }) {
  const t = { green: 'border-[#cdebd6] bg-[#f1faf3] text-[#166534]', blue: 'border-[#cfe0fb] bg-[#f2f7ff] text-[#1d4ed8]', orange: 'border-[#f6dfb8] bg-[#fff8ee] text-[#9a5b00]', red: 'border-[#f5d0d0] bg-[#fff5f5] text-[#a12b2b]' }[tone]
  return <div className={`rounded-lg border px-2.5 py-2 ${t}`}><p className="text-[11.5px] font-medium">{label}</p><p className="mt-0.5 text-[16px] font-semibold text-[#1c1c1e]">{value}</p></div>
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section className="border-t border-[#ececef] px-4 py-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-1 text-[12.5px] font-medium text-[#636366]">
        {title}<IconChevronDown className={`size-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open ? <div className="mt-2">{children}</div> : null}
    </section>
  )
}

export function ContactPanel({ conversation: c, tags, onChanged }: { conversation: Linha; tags: Tag[]; onChanged: () => void }) {
  const { orgId } = useAuth()
  const [stats, setStats] = useState<{ total: number; open: number; since: string | null; channels: ChannelKind[]; spent: number; orders: number; rating: { avg: number; count: number } | null; deals: { id: string; title: string; value: number | null; stage: { name: string; kind: string } | null }[]; purchases: { product: string | null; amount: number | null; status: string; occurred_at: string }[] } | null>(null)
  const [mine, setMine] = useState<string[]>(c.tags)
  const [message, setMessage] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([
      supabase().from('conversations').select('id, status, created_at, channel:channels(kind)').eq('contact_id', c.contact_id),
      supabase().from('contact_tags').select('tag_id').eq('contact_id', c.contact_id),
      supabase().from('purchases').select('product, amount, status, occurred_at').eq('contact_id', c.contact_id).order('occurred_at', { ascending: false }).limit(50),
      supabase().from('deals').select('id, title, value, stage:pipeline_stages(name, kind)').eq('contact_id', c.contact_id).order('created_at', { ascending: false }).limit(10),
      supabase().from('ratings').select('score').eq('contact_id', c.contact_id).limit(200),
    ]).then(([cv, ct, pu, dl, rt]) => {
      const scores = ((rt.data ?? []) as { score: number }[]).map(r => r.score)
      const convs = (cv.data ?? []) as unknown as { id: string; status: string; created_at: string; channel: { kind: ChannelKind } | null }[]
      const purchases = (pu.data ?? []) as { product: string | null; amount: number | null; status: string; occurred_at: string }[]
      const paid = purchases.filter(p => p.status === 'aprovada')
      if (!live) return
      setStats({ total: convs.length, open: convs.filter(x => x.status !== 'fechada').length, purchases, rating: scores.length ? { avg: scores.reduce((a, b) => a + b, 0) / scores.length, count: scores.length } : null, deals: (dl.data ?? []) as unknown as { id: string; title: string; value: number | null; stage: { name: string; kind: string } | null }[],
        spent: paid.reduce((t, p) => t + Number(p.amount ?? 0), 0), orders: paid.length,
        since: convs.map(x => x.created_at).sort()[0] ?? null, channels: [...new Set(convs.map(x => x.channel?.kind).filter(Boolean) as ChannelKind[])] })
      setMine((ct.data ?? []).map(r => r.tag_id as string))
    })
    return () => { live = false }
  }, [c.contact_id, c.last_message_at])

  async function toggle(tag: Tag) {
    const has = mine.includes(tag.id)
    const { error } = has
      ? await supabase().from('contact_tags').delete().eq('contact_id', c.contact_id).eq('tag_id', tag.id)
      : await supabase().from('contact_tags').insert({ workspace_id: orgId, contact_id: c.contact_id, tag_id: tag.id })
    setMessage(error ? deniedMessage(error, 'Não foi possível mudar a etiqueta.') : null)
    if (!error) { setMine(has ? mine.filter(t => t !== tag.id) : [...mine, tag.id]); onChanged() }
  }
  const copy = (what: string, value: string) => { void navigator.clipboard?.writeText(value); setCopied(what); setTimeout(() => setCopied(null), 1500) }
  const name = c.contact?.name ?? 'Contato'
  return (
    <aside aria-label="Contato" className="hidden w-[300px] shrink-0 overflow-y-auto border-l border-[#ececef] bg-white xl:block">
      <div className="px-4 pb-3 pt-4 text-center">
        <span className="mx-auto mb-2 grid size-12 place-items-center rounded-full bg-[#e9e7f5] text-[16px] font-semibold text-[#4b3f8f]">{initials(name)}</span>
        <p className="text-[17px] font-semibold">{name}</p>
        <div className="mt-2 flex justify-center gap-1.5">
          <Link href={`/crm/contatos/${c.contact_id}`} title="Abrir ficha" aria-label="Abrir ficha" className="grid size-7 place-items-center rounded-full border border-[#e5e5ea] text-[#636366] hover:bg-[#f2f2f4]"><IconAddressBook className="size-3.5" /></Link>
          {c.contact?.phone ? <button type="button" title="Copiar telefone" aria-label="Copiar telefone" onClick={() => copy('phone', c.contact!.phone!)} className="grid size-7 place-items-center rounded-full border border-[#e5e5ea] text-[#636366] hover:bg-[#f2f2f4]">{copied === 'phone' ? <IconCheck className="size-3.5" /> : <IconPhone className="size-3.5" />}</button> : null}
          {c.contact?.email ? <button type="button" title="Copiar e-mail" aria-label="Copiar e-mail" onClick={() => copy('email', c.contact!.email!)} className="grid size-7 place-items-center rounded-full border border-[#e5e5ea] text-[#636366] hover:bg-[#f2f2f4]">{copied === 'email' ? <IconCheck className="size-3.5" /> : <IconCopy className="size-3.5" />}</button> : null}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 px-4 pb-3">
        <Stat label="Total gasto" value={stats ? stats.spent.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : '—'} tone="green" />
        <Stat label="Conversas" value={stats?.total ?? '—'} tone="blue" />
        <Stat label="Pedidos" value={stats?.orders ?? '—'} tone="orange" />
        <Stat label="Em aberto" value={stats?.open ?? '—'} tone="red" />
      </div>
      {message ? <p role="alert" className="mx-4 mb-2 rounded-lg bg-[#fdf2f2] px-3 py-2 text-[12px] text-[#8a2b2b]">{message}</p> : null}
      <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1.5 px-4 pb-3 text-[13px]">
        <dt className="text-[#8e8e93]">E-mail</dt><dd className="truncate">{c.contact?.email ?? '—'}</dd>
        <dt className="text-[#8e8e93]">Telefone</dt><dd>{c.contact?.phone ? formatPhone(c.contact.phone) : '—'}</dd>
        <dt className="text-[#8e8e93]">Canais</dt><dd className="flex gap-1.5">{(stats?.channels ?? []).map(k => <ChannelIcon key={k} kind={k} />)}</dd>
        {stats?.rating ? <><dt className="text-[#8e8e93]">Avaliação</dt><dd>{'★'.repeat(Math.round(stats.rating.avg))}<span className="text-[#c7c7cc]">{'★'.repeat(5 - Math.round(stats.rating.avg))}</span> <span className="text-[12px] text-[#8e8e93]">{stats.rating.avg.toFixed(1)} ({stats.rating.count})</span></dd></> : null}
      </dl>
      <Section title="Etiquetas">
        {!tags.length ? <p className="text-[13px] text-[#8e8e93]">Crie etiquetas em <Link href="/crm/configuracoes" className="underline">Configurações</Link>.</p> : null}
        <div className="flex flex-wrap gap-1.5">
          {tags.map(t => {
            const on = mine.includes(t.id)
            return (
              <button key={t.id} type="button" onClick={() => void toggle(t)} aria-pressed={on}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px]" style={on ? { background: t.color + '22', borderColor: t.color + '55', color: t.color } : { borderColor: '#e5e5ea', color: '#636366' }}>
                <IconTag className="size-3" />{t.name}
              </button>
            )
          })}
        </div>
      </Section>
      <Section title="Negócios">
        {(stats?.deals ?? []).map(d => (
          <Link key={d.id} href="/crm/negocios" className="flex items-baseline gap-2 py-0.5 text-[12.5px] hover:underline">
            <span className="min-w-0 flex-1 truncate">{d.title}</span><span className="text-[#8e8e93]">{d.stage?.name}</span>
          </Link>
        ))}
        {!stats?.deals.length ? <p className="text-[12.5px] text-[#8e8e93]">Nenhum negócio. <Link href="/crm/negocios" className="underline">Abrir funil</Link></p> : null}
      </Section>
      {stats?.purchases.length ? (
        <Section title="Compras">
          <ul className="grid gap-1.5">
            {stats.purchases.slice(0, 6).map((p, i) => (
              <li key={i} className="flex items-baseline gap-2 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate">{p.product ?? 'Compra'}</span>
                <span className={p.status === 'aprovada' ? 'text-[#166534]' : 'text-[#8e8e93]'}>{p.amount !== null ? Number(p.amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : ''} {p.status !== 'aprovada' ? `· ${p.status}` : ''}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="Atendimento">
        <p className="flex items-center gap-2 text-[13px]"><IconUsers className="size-4 text-[#8e8e93]" />{SITUACAO[c.status].label}<span className={`ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-medium ${SITUACAO[c.status].cls}`}>{CHANNEL_LABEL[c.channel?.kind ?? 'teste']}</span></p>
      </Section>
    </aside>
  )
}
