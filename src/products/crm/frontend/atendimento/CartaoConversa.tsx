'use client'

import { IconCheck, IconFolder, IconRotate } from '@tabler/icons-react'
import { time, type Folder, type Tag } from '../data'
import { type Linha } from './caixaDeEntrada'
import { AvatarCanal, EscolherPastas, Popover, PrioridadeIcone, prioridadeDe, type Member } from './pecas'

// Uma conversa na lista: cliente e responsável, hora, número, última mensagem, prioridade, etiquetas e pastas; ao
// passar o mouse, pôr em pasta e encerrar (ou reabrir).

export function CartaoConversa({ c, aberta, responsavel, etiquetas, pastas, onAbrir, onMarcarPasta, onCriarPasta, onSituacao }: {
  c: Linha; aberta: boolean; responsavel: Member | null; etiquetas: Map<string, Tag>; pastas: Folder[]
  onAbrir: () => void; onMarcarPasta: (pasta: string, dentro: boolean) => void; onCriarPasta: (nome: string) => Promise<Folder | null>; onSituacao: (s: Linha['status']) => void
}) {
  const nome = c.contact?.name ?? 'Contato'
  const minhas = pastas.filter(p => c.folders.includes(p.id))
  const atrasada = !!c.sla_alerted_at && c.status !== 'fechada'
  return (
    <li data-conversa={c.id} className="group/cartao relative">
      <button type="button" onClick={onAbrir} aria-current={aberta}
        className={`block w-full rounded-xl border px-3 py-2.5 text-left transition-shadow ${aberta ? 'border-[#d4d4d8] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)]' : 'border-[#ececef] bg-white hover:shadow-[0_1px_3px_rgba(0,0,0,0.06)]'}`}>
        <span className="flex items-start gap-2.5">
          <AvatarCanal name={nome} kind={c.channel?.kind} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1">
              <span className={`truncate text-[13.5px] ${c.unread ? 'font-semibold text-[#111]' : 'font-medium text-[#1c1c1e]'}`}>{nome}</span>
              {responsavel ? <span className="shrink-0 truncate text-[12.5px] text-[#8e8e93]">› {responsavel.name.split(' ')[0]}</span> : null}
              <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1 text-[11.5px] text-[#8e8e93] group-hover/cartao:invisible">
                {c.unread ? <span className="size-2 rounded-full bg-[#2563eb]" aria-label={`${c.unread} não lidas`} /> : null}
                {time(c.last_message_at)}
              </span>
            </span>
            <span className={`mt-0.5 line-clamp-2 text-[13px] leading-snug ${c.unread ? 'text-[#1c1c1e]' : 'text-[#636366]'}`}>{c.last_preview || '—'}</span>
            <span className="mt-1.5 flex flex-wrap items-center gap-1">
              <span className="text-[11px] tabular-nums text-[#aeaeb2]">#{c.number}</span>
              {c.priority !== 'nenhuma' ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#ececef] px-1.5 py-[1px] text-[11px] text-[#3a3a3c]"><PrioridadeIcone p={c.priority} className="size-3" />{prioridadeDe(c.priority).label}</span>
              ) : null}
              {atrasada ? <span title="O prazo de resposta passou" className="rounded-md bg-[#fdecec] px-1.5 py-[1px] text-[11px] font-medium text-[#c0392b]">Atrasada</span> : null}
              {c.tags.slice(0, 3).map(id => {
                const t = etiquetas.get(id)
                return t ? <span key={id} className="inline-flex max-w-[120px] items-center gap-1 rounded-md border border-[#ececef] px-1.5 py-[1px] text-[11px] text-[#3a3a3c]"><span className="size-1.5 shrink-0 rounded-full" style={{ background: t.color }} /><span className="truncate">{t.name}</span></span> : null
              })}
              {minhas.slice(0, 2).map(p => <span key={p.id} className="inline-flex max-w-[110px] items-center gap-1 rounded-md bg-[#f4f4f5] px-1.5 py-[1px] text-[11px] text-[#636366]"><IconFolder className="size-3 shrink-0" style={{ color: p.color }} /><span className="truncate">{p.name}</span></span>)}
            </span>
          </span>
        </span>
      </button>
      {/* Ações rápidas: aparecem ao passar o mouse (ou com o foco do teclado). */}
      <span className="absolute right-2 top-2 hidden items-center gap-0.5 rounded-lg border border-[#ececef] bg-white p-0.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] group-focus-within/cartao:flex group-hover/cartao:flex">
        <Popover label="Pastas da conversa" align="right" trigger={abrir => (
          <button type="button" onClick={abrir} title="Pôr em pasta" aria-label="Pôr em pasta" className="grid size-6 place-items-center rounded-md text-[#636366] hover:bg-[#f2f2f4]"><IconFolder className="size-3.5" /></button>
        )}>
          {() => <EscolherPastas pastas={pastas} marcadas={c.folders} onMarcar={onMarcarPasta} onCriar={onCriarPasta} />}
        </Popover>
        {c.status === 'fechada'
          ? <button type="button" onClick={() => onSituacao('aberta')} title="Reabrir" aria-label="Reabrir" className="grid size-6 place-items-center rounded-md text-[#636366] hover:bg-[#f2f2f4]"><IconRotate className="size-3.5" /></button>
          : <button type="button" onClick={() => onSituacao('fechada')} title="Encerrar" aria-label="Encerrar" className="grid size-6 place-items-center rounded-md text-[#636366] hover:bg-[#f2f2f4]"><IconCheck className="size-3.5" /></button>}
      </span>
    </li>
  )
}
