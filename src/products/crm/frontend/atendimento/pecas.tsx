'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { IconBrandInstagram, IconBrandMessenger, IconBrandWhatsapp, IconCheck, IconChevronDown, IconFlask, IconPlus } from '@tabler/icons-react'
import { type ChannelKind } from '../../shared/rules'
import { type Conversation, type Folder, type Message, type Prioridade } from '../data'
import { type Ordem, type Situacao } from './caixaDeEntrada'

// Peças pequenas da caixa de entrada: ícone do canal, avatar, prioridade, menus, grupos da barra lateral e a escolha de
// pastas.

export type Member = { id: string; name: string; image?: string }

export const STATUS: { id: Situacao; label: string }[] = [{ id: 'abertas', label: 'Abertas' }, { id: 'aguardando', label: 'Aguardando cliente' }, { id: 'encerradas', label: 'Encerradas' }, { id: 'todas', label: 'Todas' }]
export const SORT: { id: Ordem; label: string }[] = [{ id: 'recentes', label: 'Recentes' }, { id: 'antigas', label: 'Antigas' }, { id: 'nao_lidas', label: 'Não lidas' }, { id: 'prioridade', label: 'Prioridade' }]
export const SITUACAO: Record<Conversation['status'], { label: string; cls: string }> = {
  aberta: { label: 'Aberta', cls: 'bg-[#e8f1ff] text-[#1d4ed8]' }, pendente: { label: 'Aguardando cliente', cls: 'bg-[#fff4e0] text-[#9a5b00]' }, fechada: { label: 'Encerrada', cls: 'bg-[#eef0f2] text-[#555]' },
}
export const STATUS_ICON: Record<Message['status'], string> = { recebida: '', enviando: '🕓', enviada: '✓', entregue: '✓✓', lida: '✓✓', falhou: '!' }

/** Prioridades, da maior para a menor (a ordem dos menus), com a cor de cada uma. */
export const PRIORIDADES: { id: Prioridade; label: string; cor: string }[] = [
  { id: 'urgente', label: 'Urgente', cor: '#dc2626' }, { id: 'alta', label: 'Alta', cor: '#ea580c' }, { id: 'media', label: 'Média', cor: '#2563eb' },
  { id: 'baixa', label: 'Baixa', cor: '#8e8e93' }, { id: 'nenhuma', label: 'Nenhuma', cor: '#c7c7cc' },
]
export const prioridadeDe = (p: Prioridade) => PRIORIDADES.find(x => x.id === p) ?? PRIORIDADES[4]

/** Cores para as pastas novas (a pessoa escolhe uma). */
export const CORES_PASTA = ['#7c3aed', '#2563eb', '#0891b2', '#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#8e8e93']

/** Barras de sinal da prioridade (como em ferramentas de chamados): 1 a 3 barras, ou "!" para urgente. */
export function PrioridadeIcone({ p, className = 'size-4' }: { p: Prioridade; className?: string }) {
  const { cor, label } = prioridadeDe(p)
  if (p === 'urgente') return <span aria-label={`Prioridade ${label}`} className={`${className} grid shrink-0 place-items-center rounded-[4px] text-[10px] font-bold leading-none text-white`} style={{ background: cor }}>!</span>
  const n = p === 'alta' ? 3 : p === 'media' ? 2 : p === 'baixa' ? 1 : 0
  return (
    <svg viewBox="0 0 16 16" aria-label={`Prioridade ${label}`} className={`${className} shrink-0`}>
      {[0, 1, 2].map(i => <rect key={i} x={2 + i * 4.5} y={11 - i * 3.5} width="3" height={3 + i * 3.5} rx="1" fill={i < n ? cor : '#d9d9de'} />)}
    </svg>
  )
}

export function ChannelIcon({ kind, className = 'size-4' }: { kind?: ChannelKind; className?: string }) {
  if (kind === 'whatsapp') return <IconBrandWhatsapp className={`${className} text-[#16a34a]`} stroke={2} aria-label="WhatsApp" />
  if (kind === 'instagram') return <IconBrandInstagram className={`${className} text-[#d62976]`} stroke={2} aria-label="Instagram" />
  if (kind === 'messenger') return <IconBrandMessenger className={`${className} text-[#0866ff]`} stroke={2} aria-label="Messenger" />
  return <IconFlask className={`${className} text-[#6b7280]`} stroke={2} aria-label="Canal de teste" />
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?'

/** Cor de fundo do avatar sem foto, sempre a mesma para o mesmo nome. */
const FUNDOS = [['#fde7c8', '#9a5b00'], ['#dbeafe', '#1d4ed8'], ['#ede9fe', '#5b21b6'], ['#dcfce7', '#166534'], ['#fce7f3', '#9d174d'], ['#e0f2fe', '#075985'], ['#fef3c7', '#854d0e']]
function fundoDo(nome: string) {
  let h = 0
  for (const ch of nome) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return FUNDOS[h % FUNDOS.length]
}
export function Avatar({ name, image, size = 'size-8' }: { name: string; image?: string; size?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- avatar from Clerk
  if (image) return <img src={image} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
  const [bg, fg] = fundoDo(name)
  return <span className={`${size} grid shrink-0 place-items-center rounded-full text-[12px] font-semibold`} style={{ background: bg, color: fg }}>{initials(name)}</span>
}
/** Avatar do cliente com o ícone do canal no canto (WhatsApp, Instagram, Messenger). */
export function AvatarCanal({ name, kind, size = 'size-9' }: { name: string; kind?: ChannelKind; size?: string }) {
  return (
    <span className="relative shrink-0">
      <Avatar name={name} size={size} />
      <span className="absolute -bottom-0.5 -right-0.5 grid size-[17px] place-items-center rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]"><ChannelIcon kind={kind} className="size-3" /></span>
    </span>
  )
}

export function Menu({ label, value, options, onChange, icon }: { label: string; value: string; options: { id: string; label: string }[]; onChange: (v: string) => void; icon?: ReactNode }) {
  return (
    <label className="relative inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg pl-2 pr-6 text-[12.5px] font-medium text-[#3a3a3c] hover:bg-black/[0.04]">
      {icon}<span className="sr-only">{label}</span>{options.find(o => o.id === value)?.label}
      <IconChevronDown className="pointer-events-none absolute right-1.5 size-3.5 text-[#8e8e93]" />
      <select value={value} onChange={e => onChange(e.target.value)} aria-label={label} className="absolute inset-0 cursor-pointer opacity-0">
        {options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}
export function NavItem({ active, onClick, href, icon, label, count, extra }: { active?: boolean; onClick?: () => void; href?: string; icon: ReactNode; label: string; count?: number; extra?: ReactNode }) {
  const cls = `group/item relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] ${active ? 'bg-white font-medium text-[#111] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#3a3a3c] hover:bg-black/[0.04]'}`
  const body = <>{icon}<span className="min-w-0 flex-1 truncate">{label}</span>{count ? <span className={`text-[12px] text-[#8e8e93] ${extra ? 'group-hover/item:invisible' : ''}`}>{count}</span> : null}</>
  if (href) return <Link href={href} className={cls}>{body}</Link>
  return (
    <div className={cls}>
      <button type="button" onClick={onClick} aria-pressed={active} className="absolute inset-0 rounded-lg" aria-label={label} />
      <span className="pointer-events-none contents">{body}</span>
      {extra ? <span className="absolute right-1 top-1/2 hidden -translate-y-1/2 group-hover/item:block group-focus-within/item:block">{extra}</span> : null}
    </div>
  )
}
export function Group({ title, children, open: initial = true, action }: { title: string; children: ReactNode; open?: boolean; action?: ReactNode }) {
  const [open, setOpen] = useState(initial)
  return (
    <div className="mt-4">
      <div className="flex items-center">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-7 flex-1 items-center gap-1 px-2.5 text-[12.5px] font-medium text-[#8e8e93] hover:text-[#3a3a3c]">
          {title}<IconChevronDown className={`size-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
        </button>
        {action}
      </div>
      {open ? <div className="grid gap-0.5">{children}</div> : null}
    </div>
  )
}

/** Caixinha que abre por cima (menus pequenos); fecha ao clicar fora ou com Esc. */
export function Popover({ trigger, children, align = 'left', label }: { trigger: (abrir: () => void, aberto: boolean) => ReactNode; children: (fechar: () => void) => ReactNode; align?: 'left' | 'right'; label: string }) {
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!aberto) return
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false) }
    document.addEventListener('mousedown', fora); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc) }
  }, [aberto])
  return (
    <div ref={ref} className="relative inline-flex">
      {trigger(() => setAberto(a => !a), aberto)}
      {aberto ? (
        <div role="dialog" aria-label={label} className={`absolute top-full z-30 mt-1 min-w-[220px] rounded-xl border border-[#e5e5ea] bg-white p-1.5 text-[13px] shadow-[0_12px_32px_rgba(0,0,0,0.12)] ${align === 'right' ? 'right-0' : 'left-0'}`}>
          {children(() => setAberto(false))}
        </div>
      ) : null}
    </div>
  )
}

/** Lista das pastas da pessoa com caixa de marcar (a conversa pode estar em várias) e "Nova pasta". */
export function EscolherPastas({ pastas, marcadas, onMarcar, onCriar }: {
  pastas: Folder[]; marcadas: string[]; onMarcar: (pasta: string, dentro: boolean) => void; onCriar: (nome: string) => Promise<Folder | null>
}) {
  const [nome, setNome] = useState('')
  return (
    <div>
      <p className="px-2 pb-1 pt-0.5 text-[11.5px] font-medium text-[#8e8e93]">Pastas</p>
      {!pastas.length ? <p className="px-2 py-1 text-[12.5px] text-[#8e8e93]">Você ainda não tem pastas.</p> : null}
      <ul className="max-h-56 overflow-y-auto">
        {pastas.map(p => {
          const on = marcadas.includes(p.id)
          return (
            <li key={p.id}>
              <button type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onMarcar(p.id, !on)} className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-[#f2f2f4]">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {on ? <IconCheck className="size-4 text-[#111]" /> : null}
              </button>
            </li>
          )
        })}
      </ul>
      <form className="mt-1 flex items-center gap-1 border-t border-[#f0f0f2] px-1 pt-1.5" onSubmit={e => {
        e.preventDefault()
        const n = nome.trim()
        if (n) void onCriar(n).then(p => { if (p) { onMarcar(p.id, true); setNome('') } })
      }}>
        <IconPlus className="size-4 shrink-0 text-[#8e8e93]" />
        <input value={nome} onChange={e => setNome(e.target.value)} maxLength={60} placeholder="Nova pasta" aria-label="Nome da nova pasta" className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none" />
      </form>
    </div>
  )
}

/** Tecla digitada fora de um campo de texto (para os atalhos da caixa de entrada). */
export const foraDeCampo = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null
  return !(t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)))
}

/** Tecla desenhada, para as dicas de atalho. */
export function Tecla({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-5 min-w-5 place-items-center rounded-[5px] border border-[#e5e5ea] bg-white px-1 font-sans text-[11px] text-[#636366] shadow-[0_1px_0_#e5e5ea]">{children}</kbd>
}
