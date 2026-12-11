'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { IconAdjustments, IconArrowsExchange, IconChevronDown, IconDots, IconFolder, IconInbox, IconPlus, IconTrash } from '@tabler/icons-react'
import { CORES_PASTA, ChannelIcon, Popover } from './pecas'
import { enderecoDoFiltro, useMenuAtendimento, type Selecao } from './estadoMenuAtendimento'

// A aba Atendimento do menu do Otto: todas as conversas, as pastas da pessoa (Visões), uma caixa por canal conectado,
// as etiquetas e, no fim, canais e configurações. Usa o visual do menu (variáveis --n-* de sidebar.module.css).

const ITEM = 'group/item relative flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium'
const ligado = (on: boolean) => (on ? 'bg-[var(--n-active)] text-[var(--n-text)]' : 'text-[var(--n-muted)] hover:bg-[var(--n-hover)]')

function Item({ on, onClick, href, icone, nome, n, extra }: { on: boolean; onClick?: () => void; href?: string; icone: ReactNode; nome: string; n?: number; extra?: ReactNode }) {
  const corpo = <>
    <span className="grid size-[18px] shrink-0 place-items-center text-[var(--n-faint)]">{icone}</span>
    <span className="min-w-0 flex-1 truncate">{nome}</span>
    {n ? <span className={`text-[12px] font-normal tabular-nums text-[var(--n-faint)] ${extra ? 'group-hover/item:invisible' : ''}`}>{n}</span> : null}
  </>
  if (href) return <li><Link href={href} onClick={onClick} aria-current={on ? 'page' : undefined} className={`${ITEM} ${ligado(on)}`}>{corpo}</Link></li>
  return (
    <li className={`${ITEM} ${ligado(on)}`}>
      <button type="button" onClick={onClick} aria-pressed={on} aria-label={nome} className="absolute inset-0 rounded-md" />
      <span className="pointer-events-none contents">{corpo}</span>
      {extra ? <span className="absolute right-1 top-1/2 hidden -translate-y-1/2 group-focus-within/item:block group-hover/item:block">{extra}</span> : null}
    </li>
  )
}
function Grupo({ titulo, acao, children }: { titulo: string; acao?: ReactNode; children: ReactNode }) {
  const [aberto, setAberto] = useState(true)
  return (
    <div className="mt-3.5" role="group" aria-label={titulo}>
      <div className="flex items-center">
        <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto}
          className="flex h-[30px] flex-1 items-center gap-1 rounded-md px-2 text-left text-[12px] font-medium text-[var(--n-faint)] hover:bg-[var(--n-hover)]">
          {titulo}<IconChevronDown className={`size-3.5 transition-transform ${aberto ? '' : '-rotate-90'}`} />
        </button>
        {acao}
      </div>
      {aberto ? <ul>{children}</ul> : null}
    </div>
  )
}

export function MenuAtendimento({ aoNavegar }: { aoNavegar: () => void }) {
  const estado = useMenuAtendimento()
  const pathname = usePathname(), router = useRouter()
  const [criando, setCriando] = useState(false)
  const [nome, setNome] = useState('')
  const [renomeando, setRenomeando] = useState<string | null>(null)
  const naCaixa = pathname === '/atendimento'
  const sel: Selecao = naCaixa && estado ? estado.selecao : { canal: null, etiqueta: null, pasta: null }
  const nada = { canal: null, etiqueta: null, pasta: null }
  const podeEditar = !!estado?.ativo && naCaixa
  // Na caixa de entrada, troca o filtro na hora; fora dela, volta para ela com o filtro no endereço.
  const selecionar = (s: Selecao) => {
    if (podeEditar) estado!.selecionar(s)
    else router.push(enderecoDoFiltro(s))
    aoNavegar()
  }
  const vazio = 'px-2 py-1 text-left text-[12.5px] text-[var(--n-faint)] hover:text-[var(--n-muted)]'
  const campo = 'flex h-[30px] items-center gap-2 rounded-md bg-[var(--n-active)] px-2'

  return (
    <div aria-label="Atendimento">
      <ul>
        <Item on={naCaixa && !sel.canal && !sel.etiqueta && !sel.pasta} onClick={() => selecionar(nada)} icone={<IconInbox className="size-[18px]" stroke={1.75} />} nome="Todas as conversas" n={estado?.contagens?.abertas} />
      </ul>

      <Grupo titulo="Visões" acao={podeEditar ? (
        <button type="button" onClick={() => setCriando(true)} title="Nova pasta" aria-label="Nova pasta" className="grid size-[26px] place-items-center rounded-md text-[var(--n-faint)] hover:bg-[var(--n-hover)] hover:text-[var(--n-muted)]"><IconPlus className="size-3.5" /></button>
      ) : null}>
        {(estado?.pastas ?? []).map(p => renomeando === p.id ? (
          <li key={p.id}>
            <form onSubmit={e => { e.preventDefault(); if (nome.trim()) estado!.alterarPasta(p.id, { name: nome.trim() }); setRenomeando(null) }} className={campo}>
              <IconFolder className="size-[18px] shrink-0" style={{ color: p.color }} stroke={1.75} />
              <input autoFocus value={nome} onChange={e => setNome(e.target.value)} onBlur={() => setRenomeando(null)} maxLength={60} aria-label="Nome da pasta" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" />
            </form>
          </li>
        ) : (
          <Item key={p.id} on={sel.pasta === p.id} onClick={() => selecionar({ ...nada, pasta: sel.pasta === p.id ? null : p.id })}
            icone={<IconFolder className="size-[18px]" style={{ color: p.color }} stroke={1.75} />} nome={p.name} n={estado?.contagens?.porPasta[p.id]}
            extra={podeEditar ? (
              <Popover label={`Opções da pasta ${p.name}`} align="right" trigger={abrir => (
                <button type="button" onClick={abrir} aria-label={`Opções da pasta ${p.name}`} className="grid size-6 place-items-center rounded-md text-[var(--n-muted)] hover:bg-black/[0.06]"><IconDots className="size-4" /></button>
              )}>
                {fechar => (
                  <div>
                    <button type="button" onClick={() => { setNome(p.name); setRenomeando(p.id); fechar() }} className="flex h-8 w-full items-center rounded-lg px-2 text-left hover:bg-[#f2f2f4]">Renomear</button>
                    <div className="flex flex-wrap gap-1.5 px-2 py-2" role="group" aria-label="Cor da pasta">
                      {CORES_PASTA.map(cor => <button key={cor} type="button" onClick={() => { estado!.alterarPasta(p.id, { color: cor }); fechar() }} aria-label={`Cor ${cor}`} aria-pressed={p.color === cor}
                        className={`size-5 rounded-full ${p.color === cor ? 'ring-2 ring-[#111] ring-offset-1' : ''}`} style={{ background: cor }} />)}
                    </div>
                    <button type="button" onClick={() => { if (confirm(`Excluir a pasta "${p.name}"? As conversas continuam na caixa de entrada.`)) estado!.excluirPasta(p.id); fechar() }}
                      className="flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[#c0392b] hover:bg-[#fdf2f2]"><IconTrash className="size-4" />Excluir pasta</button>
                  </div>
                )}
              </Popover>
            ) : null} />
        ))}
        {criando && podeEditar ? (
          <li>
            <form onSubmit={e => { e.preventDefault(); const n = nome.trim(); if (n) void estado!.criarPasta(n); setNome(''); setCriando(false) }} className={campo}>
              <IconFolder className="size-[18px] shrink-0 text-[var(--n-faint)]" stroke={1.75} />
              <input autoFocus value={nome} onChange={e => setNome(e.target.value)} onBlur={() => { if (!nome.trim()) setCriando(false) }} onKeyDown={e => { if (e.key === 'Escape') { setNome(''); setCriando(false) } }}
                maxLength={60} placeholder="Nome da pasta" aria-label="Nome da nova pasta" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" />
            </form>
          </li>
        ) : estado && !estado.pastas.length ? (
          <li><button type="button" onClick={() => (podeEditar ? setCriando(true) : selecionar(nada))} className={vazio}>Crie pastas para separar conversas (só você vê).</button></li>
        ) : null}
      </Grupo>

      <Grupo titulo="Caixas">
        {(estado?.canais ?? []).map(ch => <Item key={ch.id} on={sel.canal === ch.id} onClick={() => selecionar({ ...nada, canal: sel.canal === ch.id ? null : ch.id })}
          icone={<ChannelIcon kind={ch.kind} />} nome={ch.name + (ch.status === 'desconectado' ? ' (desconectado)' : '')} n={estado?.contagens?.porCanal[ch.id]} />)}
        <li><Link href="/atendimento/canais" onClick={aoNavegar} className={`${ITEM} text-[13px] font-normal text-[var(--n-faint)] hover:bg-[var(--n-hover)] hover:text-[var(--n-muted)]`}>
          <IconPlus className="size-[18px] shrink-0" stroke={1.75} />Conectar canal</Link></li>
      </Grupo>

      <Grupo titulo="Etiquetas">
        {estado && !estado.etiquetas.length ? <li><Link href="/atendimento/configuracoes" onClick={aoNavegar} className={vazio}>Criar etiquetas</Link></li> : null}
        {(estado?.etiquetas ?? []).map(t => <Item key={t.id} on={sel.etiqueta === t.id} onClick={() => selecionar({ ...nada, etiqueta: sel.etiqueta === t.id ? null : t.id })}
          icone={<span className="size-2 rounded-full" style={{ background: t.color }} />} nome={t.name} n={estado?.contagens?.porEtiqueta[t.id]} />)}
      </Grupo>

      <ul className="mt-3.5">
        <Item href="/atendimento/canais" onClick={aoNavegar} on={pathname.startsWith('/atendimento/canais')} icone={<IconArrowsExchange className="size-[18px]" stroke={1.75} />} nome="Canais" />
        <Item href="/atendimento/configuracoes" onClick={aoNavegar} on={pathname.startsWith('/atendimento/configuracoes')} icone={<IconAdjustments className="size-[18px]" stroke={1.75} />} nome="Configurações" />
      </ul>
    </div>
  )
}
