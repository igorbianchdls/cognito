'use client'

import Link from 'next/link'
import { useState } from 'react'
import { IconAddressBook, IconDots, IconFolder, IconInbox, IconPlug, IconPlus, IconSettings, IconTrash } from '@tabler/icons-react'
import { type Channel, type Folder, type Tag } from '../data'
import { CORES_PASTA, ChannelIcon, Group, initials, NavItem, Popover } from './pecas'

// A coluna da esquerda da caixa de entrada: todas as conversas, as pastas da pessoa (Visões), uma caixa por canal
// conectado, as etiquetas e os atalhos do CRM.

export type Contagens = { minhas: number; sem: number; todas: number; abertas: number; porCanal: Record<string, number>; porEtiqueta: Record<string, number>; porPasta: Record<string, number> }
type Selecao = { canal: string | null; etiqueta: string | null; pasta: string | null }

export function MenuLateral({ empresa, canais, etiquetas, pastas, contagens, selecao, onSelecionar, onCriarPasta, onAlterarPasta, onExcluirPasta }: {
  empresa: string; canais: Channel[]; etiquetas: Tag[]; pastas: Folder[]; contagens: Contagens | null; selecao: Selecao
  onSelecionar: (s: Selecao) => void; onCriarPasta: (nome: string) => Promise<Folder | null>
  onAlterarPasta: (id: string, mudanca: Partial<Pick<Folder, 'name' | 'color'>>) => void; onExcluirPasta: (id: string) => void
}) {
  const [criando, setCriando] = useState(false)
  const [nome, setNome] = useState('')
  const [renomeando, setRenomeando] = useState<string | null>(null)
  const nada = { canal: null, etiqueta: null, pasta: null }
  return (
    <nav aria-label="Caixas do atendimento" className="hidden w-[228px] shrink-0 flex-col overflow-y-auto px-1.5 py-1.5 lg:flex">
      <div className="mb-3 flex items-center gap-2 px-2 pt-1">
        <span className="grid size-6 place-items-center rounded-md bg-[#111] text-[11px] font-bold text-white">{initials(empresa).slice(0, 1)}</span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{empresa}</span>
      </div>
      <NavItem active={!selecao.canal && !selecao.etiqueta && !selecao.pasta} onClick={() => onSelecionar(nada)} icon={<IconInbox className="size-4" />} label="Todas as conversas" count={contagens?.abertas} />

      <Group title="Visões" action={
        <button type="button" onClick={() => setCriando(true)} title="Nova pasta" aria-label="Nova pasta" className="mr-1 grid size-6 place-items-center rounded-md text-[#8e8e93] hover:bg-black/[0.05] hover:text-[#3a3a3c]"><IconPlus className="size-3.5" /></button>
      }>
        {pastas.map(p => renomeando === p.id ? (
          <form key={p.id} onSubmit={e => { e.preventDefault(); if (nome.trim()) onAlterarPasta(p.id, { name: nome.trim() }); setRenomeando(null) }} className="flex h-8 items-center gap-2.5 rounded-lg bg-white px-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
            <IconFolder className="size-4 shrink-0" style={{ color: p.color }} />
            <input autoFocus value={nome} onChange={e => setNome(e.target.value)} onBlur={() => setRenomeando(null)} maxLength={60} aria-label="Nome da pasta" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
          </form>
        ) : (
          <NavItem key={p.id} active={selecao.pasta === p.id} onClick={() => onSelecionar({ ...nada, pasta: selecao.pasta === p.id ? null : p.id })}
            icon={<IconFolder className="size-4 shrink-0" style={{ color: p.color }} />} label={p.name} count={contagens?.porPasta[p.id]}
            extra={
              <Popover label={`Opções da pasta ${p.name}`} align="right" trigger={abrir => (
                <button type="button" onClick={abrir} aria-label={`Opções da pasta ${p.name}`} className="grid size-6 place-items-center rounded-md text-[#636366] hover:bg-black/[0.06]"><IconDots className="size-4" /></button>
              )}>
                {fechar => (
                  <div>
                    <button type="button" onClick={() => { setNome(p.name); setRenomeando(p.id); fechar() }} className="flex h-8 w-full items-center rounded-lg px-2 text-left hover:bg-[#f2f2f4]">Renomear</button>
                    <div className="flex flex-wrap gap-1.5 px-2 py-2" role="group" aria-label="Cor da pasta">
                      {CORES_PASTA.map(cor => <button key={cor} type="button" onClick={() => { onAlterarPasta(p.id, { color: cor }); fechar() }} aria-label={`Cor ${cor}`} aria-pressed={p.color === cor}
                        className={`size-5 rounded-full ${p.color === cor ? 'ring-2 ring-[#111] ring-offset-1' : ''}`} style={{ background: cor }} />)}
                    </div>
                    <button type="button" onClick={() => { if (confirm(`Excluir a pasta "${p.name}"? As conversas continuam na caixa de entrada.`)) onExcluirPasta(p.id); fechar() }}
                      className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[#c0392b] hover:bg-[#fdf2f2]"><IconTrash className="size-4" />Excluir pasta</button>
                  </div>
                )}
              </Popover>
            } />
        ))}
        {criando ? (
          <form onSubmit={e => { e.preventDefault(); const n = nome.trim(); if (n) void onCriarPasta(n); setNome(''); setCriando(false) }} className="flex h-8 items-center gap-2.5 rounded-lg bg-white px-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)]">
            <IconFolder className="size-4 shrink-0 text-[#8e8e93]" />
            <input autoFocus value={nome} onChange={e => setNome(e.target.value)} onBlur={() => { if (!nome.trim()) setCriando(false) }} onKeyDown={e => { if (e.key === 'Escape') { setNome(''); setCriando(false) } }}
              maxLength={60} placeholder="Nome da pasta" aria-label="Nome da nova pasta" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none" />
          </form>
        ) : !pastas.length ? (
          <button type="button" onClick={() => setCriando(true)} className="px-2.5 py-1 text-left text-[12.5px] text-[#8e8e93] hover:text-[#3a3a3c]">Crie pastas para separar conversas (só você vê).</button>
        ) : null}
      </Group>

      <Group title="Caixas">
        {canais.map(ch => <NavItem key={ch.id} active={selecao.canal === ch.id} onClick={() => onSelecionar({ ...nada, canal: selecao.canal === ch.id ? null : ch.id })}
          icon={<ChannelIcon kind={ch.kind} />} label={ch.name + (ch.status === 'desconectado' ? ' (desconectado)' : '')} count={contagens?.porCanal[ch.id]} />)}
        <Link href="/crm/canais" className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-[#8e8e93] hover:bg-black/[0.04] hover:text-[#3a3a3c]"><IconPlus className="size-4" />Conectar canal</Link>
      </Group>

      <Group title="Etiquetas">
        {!etiquetas.length ? <Link href="/crm/configuracoes" className="px-2.5 py-1 text-[12.5px] text-[#8e8e93] underline">Criar etiquetas</Link> : null}
        {etiquetas.map(t => <NavItem key={t.id} active={selecao.etiqueta === t.id} onClick={() => onSelecionar({ ...nada, etiqueta: selecao.etiqueta === t.id ? null : t.id })}
          icon={<span className="mx-1 size-2 shrink-0 rounded-full" style={{ background: t.color }} />} label={t.name} count={contagens?.porEtiqueta[t.id]} />)}
      </Group>

      <Group title="Ferramentas" open={false}>
        <NavItem href="/crm/contatos" icon={<IconAddressBook className="size-4" />} label="Contatos" />
        <NavItem href="/crm/canais" icon={<IconPlug className="size-4" />} label="Canais" />
        <NavItem href="/crm/configuracoes" icon={<IconSettings className="size-4" />} label="Etiquetas e respostas" />
      </Group>
    </nav>
  )
}
