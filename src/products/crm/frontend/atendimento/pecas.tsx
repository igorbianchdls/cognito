'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { IconBrandInstagram, IconBrandMessenger, IconBrandWhatsapp, IconChevronDown, IconFlask } from '@tabler/icons-react'
import { type ChannelKind } from '../../shared/rules'
import { type Conversation, type Message } from '../data'
import { type Ordem, type Situacao } from './caixaDeEntrada'

// Peças pequenas da caixa de entrada: ícone do canal, avatar, menus e grupos da barra lateral.

export type Member = { id: string; name: string; image?: string }

export const STATUS: { id: Situacao; label: string }[] = [{ id: 'abertas', label: 'Abertas' }, { id: 'aguardando', label: 'Aguardando cliente' }, { id: 'encerradas', label: 'Encerradas' }, { id: 'todas', label: 'Todas' }]
export const SORT: { id: Ordem; label: string }[] = [{ id: 'recentes', label: 'Recentes' }, { id: 'antigas', label: 'Antigas' }, { id: 'nao_lidas', label: 'Não lidas' }]
export const SITUACAO: Record<Conversation['status'], { label: string; cls: string }> = {
  aberta: { label: 'Aberta', cls: 'bg-[#e8f1ff] text-[#1d4ed8]' }, pendente: { label: 'Aguardando cliente', cls: 'bg-[#fff4e0] text-[#9a5b00]' }, fechada: { label: 'Encerrada', cls: 'bg-[#eef0f2] text-[#555]' },
}
export const STATUS_ICON: Record<Message['status'], string> = { recebida: '', enviando: '🕓', enviada: '✓', entregue: '✓✓', lida: '✓✓', falhou: '!' }

export function ChannelIcon({ kind, className = 'size-4' }: { kind?: ChannelKind; className?: string }) {
  if (kind === 'whatsapp') return <IconBrandWhatsapp className={`${className} text-[#16a34a]`} stroke={2} aria-label="WhatsApp" />
  if (kind === 'instagram') return <IconBrandInstagram className={`${className} text-[#d62976]`} stroke={2} aria-label="Instagram" />
  if (kind === 'messenger') return <IconBrandMessenger className={`${className} text-[#0866ff]`} stroke={2} aria-label="Messenger" />
  return <IconFlask className={`${className} text-[#6b7280]`} stroke={2} aria-label="Canal de teste" />
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?'
export function Avatar({ name, image, size = 'size-8' }: { name: string; image?: string; size?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- avatar from Clerk
  if (image) return <img src={image} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
  return <span className={`${size} grid shrink-0 place-items-center rounded-full bg-[#e9e7f5] text-[12px] font-semibold text-[#4b3f8f]`}>{initials(name)}</span>
}
export function Menu({ label, value, options, onChange, icon }: { label: string; value: string; options: { id: string; label: string }[]; onChange: (v: string) => void; icon?: ReactNode }) {
  return (
    <label className="relative inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#f2f2f4] pl-2 pr-6 text-[12px] font-medium text-[#333] hover:bg-[#e9e9ec]">
      {icon}<span className="sr-only">{label}</span>{options.find(o => o.id === value)?.label}
      <IconChevronDown className="pointer-events-none absolute right-1.5 size-3.5" />
      <select value={value} onChange={e => onChange(e.target.value)} aria-label={label} className="absolute inset-0 cursor-pointer opacity-0">
        {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}
export function NavItem({ active, onClick, href, icon, label, count }: { active?: boolean; onClick?: () => void; href?: string; icon: ReactNode; label: string; count?: number }) {
  const cls = `flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] ${active ? 'bg-white font-medium text-[#111] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#3a3a3c] hover:bg-black/[0.04]'}`
  const body = <>{icon}<span className="min-w-0 flex-1 truncate">{label}</span>{count ? <span className="text-[12px] text-[#8e8e93]">{count}</span> : null}</>
  return href ? <Link href={href} className={cls}>{body}</Link> : <button type="button" onClick={onClick} aria-pressed={active} className={cls}>{body}</button>
}
export function Group({ title, children, open: initial = true }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className="mt-4">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-7 w-full items-center gap-1 px-2.5 text-[12.5px] font-medium text-[#8e8e93] hover:text-[#3a3a3c]">
        {title}<IconChevronDown className={`size-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open ? <div className="grid gap-0.5">{children}</div> : null}
    </div>
  )
}
