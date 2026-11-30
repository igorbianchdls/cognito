'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, usePathname, useRouter } from 'next/navigation'
import {
  ChevronRight, Copy, Sparkles, FileText, FileUp, House, Link2, Lock, MoreHorizontal, PenLine, Plus, Star, StarOff, Trash2, Undo2,
} from 'lucide-react'
import { montarArvore, posicaoEntre, tituloExibido, type Espaco, type NoArvore } from '@/products/notas/shared/arvore'
import { notasApi, type ItemLixeira } from './api'
import { ItemMenu, Menu } from './Menu'
import { useLocal } from './local'
import { CaixaDeEntrada } from './CaixaDeEntrada'
import { useNotas } from './NotasProvider'
import { ABRIR_IMPORTACAO } from './eventos'
import { IconePagina } from './IconePagina'
import x from './notas.module.css'

type Soltar = { id: string; onde: 'antes' | 'dentro' | 'depois' } | null

/** Setas na árvore (como no Notion): ↑/↓ andam entre as linhas visíveis, → expande, ← recolhe ou vai para a mãe. */
function navegarComSetas(e: React.KeyboardEvent<HTMLElement>, aberta: boolean, temFilhas: boolean, alternar: () => void) {
  const linhas = [...document.querySelectorAll<HTMLElement>('[data-notas-linha]')]
  const i = linhas.indexOf(e.currentTarget)
  if (e.key === 'ArrowDown') { e.preventDefault(); linhas[i + 1]?.focus() }
  else if (e.key === 'ArrowUp') { e.preventDefault(); linhas[i - 1]?.focus() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); if (!aberta) alternar(); else if (temFilhas) linhas[i + 1]?.focus() }
  else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    if (aberta) { alternar(); return }
    const nivel = Number(e.currentTarget.dataset.nivel)
    for (let j = i - 1; j >= 0; j--) if (Number(linhas[j].dataset.nivel) < nivel) { linhas[j].focus(); break }
  }
}

/** Uma linha da árvore com as filhas (recuo de 12px por nível, como no Notion). */
function Linha({ no, nivel, abertas, alternar, atual, soltar, setSoltar, arrastando, setArrastando, onSoltar, aoAbrir }: {
  no: NoArvore; nivel: number; abertas: Set<string>; alternar: (id: string) => void; atual: string | undefined
  soltar: Soltar; setSoltar: (s: Soltar) => void; arrastando: string | null; setArrastando: (id: string | null) => void
  onSoltar: (alvo: NoArvore, onde: 'antes' | 'dentro' | 'depois') => void; aoAbrir?: () => void
}) {
  const { criar, arquivar, duplicar, favoritar, arvore, avisar, renomear } = useNotas()
  const router = useRouter()
  const [menu, setMenu] = useState<HTMLElement | { x: number; y: number } | null>(null)
  const [renomeando, setRenomeando] = useState(false)
  const abrir = () => { router.push(`/notas/${no.id}`); aoAbrir?.() }
  const ehBase = no.tipo === 'base'
  const aberta = abertas.has(no.id)
  const favorita = arvore?.favoritos.includes(no.id) ?? false
  const marca = soltar?.id === no.id ? soltar.onde : null

  return <>
    <div role="treeitem" aria-expanded={no.filhos.length ? aberta : undefined} aria-selected={atual === no.id} tabIndex={0} data-notas-linha data-nivel={nivel}
      onContextMenu={e => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) }}
      className={`${x.row} ${atual === no.id ? x.rowOn : ''} ${menu ? x.rowMenuOpen : ''} ${marca === 'dentro' ? x.dropInside : marca === 'antes' ? x.dropBefore : marca === 'depois' ? x.dropAfter : ''}`}
      style={{ paddingLeft: 4 + nivel * 12 }} draggable={!renomeando}
      onClick={() => { if (!renomeando) abrir() }} onDoubleClick={e => { e.preventDefault(); setRenomeando(true) }}
      onKeyDown={e => {
        if (renomeando || e.target !== e.currentTarget) return
        const ctrl = e.ctrlKey || e.metaKey
        if (e.key === 'Enter') abrir()
        else if (e.key === 'F2') { e.preventDefault(); setRenomeando(true) }
        else if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); void duplicar(no.id) }
        else if (e.key === 'Delete' || (ctrl && e.key === 'Backspace')) { e.preventDefault(); void arquivar(no.id) }
        else navegarComSetas(e, aberta, no.filhos.length > 0, () => alternar(no.id))
      }}
      onDragStart={e => { setArrastando(no.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', no.id) }}
      onDragEnd={() => { setArrastando(null); setSoltar(null) }}
      onDragOver={e => {
        if (!arrastando || arrastando === no.id) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height
        setSoltar({ id: no.id, onde: y < .25 ? 'antes' : y > .75 ? 'depois' : 'dentro' })
      }}
      onDrop={e => { e.preventDefault(); if (marca) onSoltar(no, marca); setSoltar(null) }}>
      <span className={x.rowIcon}>
        {no.icone ? <span className={x.emoji}>{no.icone}</span> : <IconePagina tipo={no.tipo} tamanho={16} className={x.glyph} />}
        <button type="button" className={`${x.toggle} ${aberta ? x.toggleOpen : ''}`} aria-label={aberta ? 'Recolher' : 'Expandir'}
          onClick={e => { e.stopPropagation(); alternar(no.id) }}><ChevronRight size={14} /></button>
      </span>
      {renomeando
        ? <input autoFocus className={x.rowRename} defaultValue={no.titulo} aria-label="Novo título" maxLength={500}
          onClick={e => e.stopPropagation()} onFocus={e => e.currentTarget.select()}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Escape') setRenomeando(false)
            if (e.key === 'Enter') { setRenomeando(false); if (e.currentTarget.value !== no.titulo) void renomear(no.id, e.currentTarget.value) }
          }}
          onBlur={e => { setRenomeando(false); if (e.currentTarget.value !== no.titulo) void renomear(no.id, e.currentTarget.value) }} />
        : <span className={x.rowTitle}>{tituloExibido(no.titulo)}</span>}
      {no.acesso === 'restrito' && !renomeando && <Lock size={12} className={x.glyph} style={{ flexShrink: 0, marginLeft: 2 }} aria-label="Acesso restrito" />}
      <span className={x.rowActions}>
        <button type="button" className={x.rowBtn} aria-label="Mais ações" title="Excluir, duplicar e mais…"
          onClick={e => { e.stopPropagation(); setMenu(e.currentTarget) }}><MoreHorizontal size={16} /></button>
        <button type="button" className={x.rowBtn} aria-label={ehBase ? 'Novo item' : 'Adicionar página dentro'} title={ehBase ? 'Adicionar um item à base' : 'Adicionar uma página dentro'}
          onClick={e => { e.stopPropagation(); if (!aberta) alternar(no.id); void criar({ parent_id: no.id }) }}><Plus size={16} /></button>
      </span>
    </div>
    {menu && <Menu ancora={menu} onFechar={() => setMenu(null)}>
      <ItemMenu icone={favorita ? StarOff : Star} onClick={() => { setMenu(null); void favoritar(no.id, !favorita) }}>{favorita ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</ItemMenu>
      <div className={x.menuSep} />
      <ItemMenu icone={PenLine} atalho="F2" onClick={() => { setMenu(null); setRenomeando(true) }}>Renomear</ItemMenu>
      <ItemMenu icone={Link2} onClick={() => { setMenu(null); void navigator.clipboard.writeText(`${location.origin}/notas/${no.id}`).then(() => avisar('Link copiado.')) }}>Copiar link</ItemMenu>
      <ItemMenu icone={Copy} atalho="Ctrl+D" onClick={() => { setMenu(null); void duplicar(no.id) }}>Duplicar</ItemMenu>
      <ItemMenu icone={Trash2} perigo atalho="Del" onClick={() => { setMenu(null); void arquivar(no.id) }}>Mover para a lixeira</ItemMenu>
    </Menu>}
    {aberta && !ehBase && (no.filhos.length
      ? no.filhos.map(filho => <Linha key={filho.id} no={filho} nivel={nivel + 1} abertas={abertas} alternar={alternar} atual={atual}
        soltar={soltar} setSoltar={setSoltar} arrastando={arrastando} setArrastando={setArrastando} onSoltar={onSoltar} aoAbrir={aoAbrir} />)
      : <div className={x.empty} style={{ paddingLeft: 30 + (nivel + 1) * 12 }}>Nenhuma página dentro</div>)}
  </>
}

/** Lixeira: busca, restaurar e apagar de vez. */
function Lixeira({ ancora, onFechar }: { ancora: HTMLElement; onFechar: () => void }) {
  const { recarregar, avisar } = useNotas()
  const router = useRouter()
  const [itens, setItens] = useState<ItemLixeira[] | null>(null)
  const [filtro, setFiltro] = useState('')
  const carregar = useCallback(() => notasApi<ItemLixeira[]>('/lixeira').then(setItens).catch(e => avisar((e as Error).message)), [avisar])
  useEffect(() => { void carregar() }, [carregar])
  const restaurar = async (id: string) => {
    try { await notasApi(`/paginas/${id}/restaurar`, { method: 'POST' }); await Promise.all([carregar(), recarregar()]); avisar('Página restaurada.') } catch (e) { avisar((e as Error).message) }
  }
  const apagar = async (id: string) => {
    if (!window.confirm('Apagar de vez esta página e as subpáginas? Não dá para desfazer.')) return
    try { await notasApi(`/paginas/${id}?definitivo=1`, { method: 'DELETE' }); await carregar() } catch (e) { avisar((e as Error).message) }
  }
  const visiveis = (itens ?? []).filter(i => tituloExibido(i.titulo).toLowerCase().includes(filtro.toLowerCase()))
  return <Menu ancora={ancora} onFechar={onFechar} className={x.trash}>
    <input autoFocus value={filtro} onChange={e => setFiltro(e.target.value)} placeholder="Filtrar por título da página…" aria-label="Filtrar a lixeira" />
    <div className={x.trashList}>
      {itens === null ? <div className={x.searchEmpty}>Carregando…</div> : !visiveis.length ? <div className={x.searchEmpty}>A lixeira está vazia.</div>
        : visiveis.map(i => <div key={i.id} className={x.trashRow}>
          <span>{i.icone ?? <FileText size={16} />}</span>
          <span role="button" tabIndex={0} onClick={() => { onFechar(); router.push(`/notas/${i.id}`) }} onKeyDown={e => { if (e.key === 'Enter') router.push(`/notas/${i.id}`) }}>
            {tituloExibido(i.titulo)} {i.mae && <small>· {tituloExibido(i.mae)}</small>}
          </span>
          <button type="button" className={x.rowBtn} aria-label="Restaurar" title="Restaurar" onClick={() => void restaurar(i.id)}><Undo2 size={16} /></button>
          <button type="button" className={x.rowBtn} aria-label="Apagar de vez" title="Apagar de vez" onClick={() => void apagar(i.id)}><Trash2 size={16} /></button>
        </div>)}
    </div>
  </Menu>
}

/**
 * As Notas dentro do menu do Otto (aba Notas, como a barra do Notion): Início, Caixa de entrada, Artefatos, Favoritos,
 * Equipe, Particular, Compartilhadas comigo, Importar, Lixeira e Nova página. Quem desenha a barra é o menu do Otto.
 */
export function ArvoreNotas({ aoAbrir }: { aoAbrir?: () => void }) {
  const { arvore, erro, criar, mover, recarregar, avisar } = useNotas()
  const eu = arvore?.eu ?? null
  const router = useRouter()
  const [importando, setImportando] = useState(false)
  const entradaArquivo = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const abrir = () => entradaArquivo.current?.click()
    window.addEventListener(ABRIR_IMPORTACAO, abrir)
    return () => window.removeEventListener(ABRIR_IMPORTACAO, abrir)
  }, [])
  const params = useParams<{ id?: string }>()
  const pathname = usePathname()
  const [abertasSalvas, salvarAbertas] = useLocal<string[]>('notas:abertas', [])
  const [soltar, setSoltar] = useState<Soltar>(null)
  const [arrastando, setArrastando] = useState<string | null>(null)
  const [lixeira, setLixeira] = useState<HTMLElement | null>(null)

  // A página aberta fica visível: as mães dela aparecem expandidas.
  const abertas = useMemo(() => {
    const conjunto = new Set(abertasSalvas)
    if (arvore && params.id) {
      const porId = new Map(arvore.paginas.map(p => [p.id, p]))
      for (let mae = porId.get(params.id)?.parent_id; mae && !conjunto.has(mae); mae = porId.get(mae)?.parent_id) conjunto.add(mae)
    }
    return conjunto
  }, [abertasSalvas, arvore, params.id])
  const alternar = (id: string) => {
    const nova = new Set(abertas); if (nova.has(id)) nova.delete(id); else nova.add(id)
    salvarAbertas([...nova])
  }

  // Artefatos soltos (sem página-mãe) ficam na aba Artefatos, não na árvore; os que estão dentro de uma página aparecem nela.
  const paginasDaArvore = useMemo(() => (arvore?.paginas ?? []).filter(p => !(p.tipo === 'artefato' && !p.parent_id)), [arvore])
  const equipe = useMemo(() => arvore ? montarArvore(paginasDaArvore, 'equipe') : [], [arvore, paginasDaArvore])
  // Particular: as minhas. Particulares de outras pessoas que eu enxergo foram compartilhadas comigo.
  const minhas = useMemo(() => paginasDaArvore.filter(p => p.espaco !== 'particular' || !eu || !p.created_by || p.created_by === eu), [paginasDaArvore, eu])
  const particular = useMemo(() => montarArvore(minhas, 'particular'), [minhas])
  const compartilhadas = useMemo(() => {
    if (!arvore || !eu) return []
    const deOutros = arvore.paginas.filter(p => p.espaco === 'particular' && p.created_by && p.created_by !== eu)
    return montarArvore(deOutros, 'particular')
  }, [arvore, eu])
  const importar = async (arquivo: File) => {
    setImportando(true)
    try { const { importarArquivo } = await import('./importar'); const id = await importarArquivo(arquivo, arvore?.pode_editar_equipe === false ? 'particular' : 'equipe', (feitas, total) => avisar(`Importando ${feitas} de ${total}…`)); await recarregar(); router.push(`/notas/${id}`) }
    catch (e) { avisar((e as Error).message) } finally { setImportando(false) }
  }
  const favoritos = useMemo(() => {
    if (!arvore) return []
    const todas = [...equipe, ...particular]
    const achar = (nos: NoArvore[], id: string): NoArvore | undefined => { for (const n of nos) { if (n.id === id) return n; const f = achar(n.filhos, id); if (f) return f } }
    return arvore.favoritos.map(id => achar(todas, id)).filter((n): n is NoArvore => Boolean(n))
  }, [arvore, equipe, particular])

  /** Soltar uma página arrastada antes, depois ou dentro de outra. */
  const onSoltar = (alvo: NoArvore, onde: 'antes' | 'dentro' | 'depois') => {
    if (!arvore || !arrastando || arrastando === alvo.id) return
    if (onde === 'dentro') {
      const irmas = arvore.paginas.filter(p => p.parent_id === alvo.id).sort((a, b) => a.posicao - b.posicao)
      if (!abertas.has(alvo.id)) alternar(alvo.id)
      void mover(arrastando, { parent_id: alvo.id, espaco: alvo.espaco, posicao: posicaoEntre(irmas.at(-1)?.posicao ?? null, null) })
      return
    }
    const irmas = arvore.paginas.filter(p => p.parent_id === alvo.parent_id && p.espaco === alvo.espaco && p.id !== arrastando).sort((a, b) => a.posicao - b.posicao)
    const indice = irmas.findIndex(p => p.id === alvo.id)
    const antes = onde === 'antes' ? irmas[indice - 1]?.posicao ?? null : alvo.posicao
    const depois = onde === 'antes' ? alvo.posicao : irmas[indice + 1]?.posicao ?? null
    void mover(arrastando, { parent_id: alvo.parent_id, espaco: alvo.espaco, posicao: posicaoEntre(antes, depois) })
  }

  const props = { abertas, alternar, atual: params.id, soltar, setSoltar, arrastando, setArrastando, onSoltar, aoAbrir }
  const secao = (titulo: string, espaco: Espaco, nos: NoArvore[]) => <div role="group" aria-label={titulo}>
    <div className={x.sectionHead}
      onDragOver={e => { if (arrastando) e.preventDefault() }}
      onDrop={e => { e.preventDefault(); if (arrastando && arvore) void mover(arrastando, { parent_id: null, espaco, posicao: posicaoEntre(nos.at(-1)?.posicao ?? null, null) }) }}>
      <span>{titulo}</span>
      <button type="button" className={x.sectionAdd} aria-label={`Nova página em ${titulo}`} title="Adicionar uma página" onClick={() => void criar({ espaco })}><Plus size={14} /></button>
    </div>
    {nos.length ? nos.map(no => <Linha key={no.id} no={no} nivel={0} {...props} />)
      : <div className={x.empty} style={{ paddingLeft: 12 }}>{espaco === 'particular' ? 'Só você vê as páginas daqui.' : 'Nenhuma página ainda.'}</div>}
  </div>

  return <div className={x.arvoreNoMenu}>
    <Link href="/notas" className={`${x.navItem} ${pathname === '/notas' ? x.navOn : ''}`} onClick={aoAbrir}><House size={16} />Início</Link>
    <CaixaDeEntrada classe={x.navItem} />
    <Link href="/artefatos" className={`${x.navItem} ${pathname.startsWith('/artefatos') ? x.navOn : ''}`} onClick={aoAbrir}><Sparkles size={16} />Artefatos</Link>

    {erro && <div className={x.empty} style={{ padding: '0 16px', height: 'auto' }}>
      <span>{erro} <button type="button" onClick={() => void recarregar()} style={{ textDecoration: 'underline' }}>Tentar de novo</button></span>
    </div>}
    {!arvore && !erro && <div className={x.empty} style={{ paddingLeft: 16 }}>Carregando páginas…</div>}
    {favoritos.length > 0 && <div role="group" aria-label="Favoritos">
      <div className={x.sectionHead}><span>Favoritos</span></div>
      {favoritos.map(no => <Linha key={`fav-${no.id}`} no={no} nivel={0} {...props} />)}
    </div>}
    {arvore && <div role="tree" aria-label="Páginas">
      {secao('Equipe', 'equipe', equipe)}
      {secao('Particular', 'particular', particular)}
      {compartilhadas.length > 0 && <div role="group" aria-label="Compartilhadas comigo">
        <div className={x.sectionHead}><span>Compartilhadas comigo</span></div>
        {compartilhadas.map(no => <Linha key={`comp-${no.id}`} no={no} nivel={0} {...props} />)}
      </div>}
    </div>}
    <div className={x.arvoreRodape}>
      <button type="button" className={x.navItem} disabled={importando} onClick={() => entradaArquivo.current?.click()}>
        <FileUp size={16} />{importando ? 'Importando…' : 'Importar'}<small className={x.navDica}>Markdown, CSV, Notion</small>
      </button>
      <input ref={entradaArquivo} type="file" accept=".md,.markdown,.txt,.html,.htm,.csv,.zip" hidden aria-label="Arquivo para importar"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importar(f) }} />
      <button type="button" className={x.navItem} onClick={e => setLixeira(e.currentTarget)}><Trash2 size={16} />Lixeira</button>
      <button type="button" className={x.navItem} title="Nova página (Ctrl+Alt+N)" onClick={() => void criar({ espaco: arvore?.pode_editar_equipe === false ? 'particular' : 'equipe' })}><Plus size={16} />Nova página</button>
    </div>
    {lixeira && <Lixeira ancora={lixeira} onFechar={() => setLixeira(null)} />}
  </div>
}
