'use client'

import { useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import type { Plataforma } from '@/products/erp/shared/ecommerce'
import { CatalogPicker, DialogActions, DialogError, ErrorBanner, Field, NativeSelect, currency, erpJson, errorMessage, inputClass, toNumber, type Option } from '../vendas/commercialUi'
import { Aviso, LojaField, NomeLoja, Paginas, Tabela, endereco, useLista, useLojas } from './comum'

type Anuncio = { id: string; externo_id: string; titulo: string; sku: string | null; situacao: 'ativo' | 'pausado'; link: string | null; estoque_do_canal: boolean; preco_canal: number | null; preco_proprio: number | null; estoque_enviado: number | null
  erro: string | null; produto_id: string | null; produto: string | null; produto_sku: string | null; canal: string; plataforma: Plataforma }
type Resposta = { records: Anuncio[]; hasMore: boolean; resumo: { todos: number; sem_produto: number; ligados: number; erro: number } }

// Anúncios de cada loja e o produto do ERP de cada um: é a ligação que faz o estoque e os pedidos funcionarem.
export function AdsPage() {
  const { can } = useErpAccess(), { data: lojas } = useLojas()
  const [filtro, setFiltro] = useState({ busca: '', canal: '', situacao: 'todos', pagina: 1 })
  const { data, loading, error, setError, reload } = useLista<Resposta>(endereco('/api/erp/ecommerce/anuncios', filtro))
  const [ligando, setLigando] = useState<Anuncio | null>(null), [publicando, setPublicando] = useState(false), [aviso, setAviso] = useState<string | null>(null)
  const mudar = (v: Partial<typeof filtro>) => setFiltro(f => ({ ...f, pagina: 1, ...v }))
  const gerencia = can('erp.vendas.gerenciar'), publica = lojas?.records.filter(l => l.situacao === 'conectado' && lojas.plataformas.find(p => p.id === l.plataforma)?.publica) ?? []
  async function ligarTodos() {
    setError(null)
    try { const r = await erpJson<{ ligados: number }>('/api/erp/ecommerce/anuncios/ligar', { method: 'POST', body: {} }); setAviso(r.ligados ? `${r.ligados} anúncio(s) ligado(s) pelo SKU.` : 'Nenhum anúncio novo com o mesmo SKU de um produto.'); reload() }
    catch (e) { setError(errorMessage(e, 'Não foi possível ligar os anúncios.')) }
  }
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Ecommerce" title="Anúncios" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    {gerencia ? <ErpActionBar actions={[...(publica.length ? [{ label: 'Publicar produto', primary: true, onClick: () => setPublicando(true) }] : []), { label: 'Ligar pelo SKU', onClick: () => void ligarTodos() }]} /> : null}
    <ErpFilterBar><ErpSearchField value={filtro.busca} onChange={busca => mudar({ busca })} label="Pesquisar anúncios" placeholder="Título, SKU ou produto" /><LojaField lojas={lojas?.records} value={filtro.canal} onChange={canal => mudar({ canal })} /></ErpFilterBar>
    <ErpKpiCards countOnly activeId={filtro.situacao} onSelect={situacao => mudar({ situacao })} loading={loading && !data} cards={[
      { id: 'sem_produto', label: 'Sem produto ligado', value: '', count: data?.resumo.sem_produto ?? 0, tone: 'warning' }, { id: 'erro', label: 'Com erro', value: '', count: data?.resumo.erro ?? 0, tone: 'danger' },
      { id: 'ligados', label: 'Ligados', value: '', count: data?.resumo.ligados ?? 0, tone: 'success' }, { id: 'todos', label: 'Todos', value: '', count: data?.resumo.todos ?? 0 }]} />
    <ErrorBanner error={error} />{aviso ? <Aviso>{aviso}</Aviso> : null}
    <Tabela colunas={['Anúncio', 'Loja', 'Produto do ERP', 'Estoque na loja', 'Preço na loja', 'Situação', '']} loading={loading} tem={Boolean(data?.records.length)} vazio="Nenhum anúncio" vazioTexto="Os anúncios aparecem aqui depois que uma loja é conectada.">
      {data?.records.map(a => <TableRow key={a.id}>
        <TableCell className="max-w-[320px] whitespace-normal font-medium">{a.link ? <a href={a.link} target="_blank" rel="noreferrer" className="hover:underline">{a.titulo}</a> : a.titulo}<span className="block text-xs font-normal text-gray-500">{a.sku ? `SKU ${a.sku}` : 'Sem SKU'}</span></TableCell>
        <TableCell><NomeLoja nome={a.canal} plataforma={a.plataforma} /></TableCell>
        <TableCell className="max-w-[260px] whitespace-normal">{a.produto ? <>{a.produto}<span className="block text-xs text-gray-500">{a.produto_sku}</span></> : <ErpStatusBadge status="sem_produto" label="Sem produto" tone="warning" />}</TableCell>
        <TableCell className="tabular-nums">{a.estoque_do_canal ? 'Centro da loja' : a.estoque_enviado ?? '—'}</TableCell>
        <TableCell className="tabular-nums">{a.preco_canal == null ? '—' : currency(a.preco_canal)}{a.preco_proprio ? <span className="block text-xs text-gray-500">Preço próprio: {currency(a.preco_proprio)}</span> : null}</TableCell>
        <TableCell className="max-w-[240px] whitespace-normal">{a.erro ? <span className="text-[13px] text-rose-700">{a.erro}</span> : <ErpStatusBadge status={a.situacao} tone={a.situacao === 'ativo' ? 'success' : 'default'} />}</TableCell>
        <TableCell className="text-right"><ErpRowActions items={[gerencia && { label: a.produto_id ? 'Trocar produto ou preço' : 'Ligar a um produto', onClick: () => setLigando(a) }]} /></TableCell>
      </TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.hasMore} onChange={pagina => setFiltro(f => ({ ...f, pagina }))} />
    {ligando ? <Ligar anuncio={ligando} onClose={() => setLigando(null)} onDone={() => { setLigando(null); reload() }} /> : null}
    {publicando ? <Publicar lojas={publica} onClose={() => setPublicando(false)} onDone={t => { setPublicando(false); setAviso(t); reload() }} /> : null}
  </div>
}

function Ligar({ anuncio, onClose, onDone }: { anuncio: Anuncio; onClose: () => void; onDone: () => void }) {
  const [produto, setProduto] = useState<Option | null>(anuncio.produto_id ? { id: anuncio.produto_id, nome: anuncio.produto ?? '' } : null)
  const [preco, setPreco] = useState(anuncio.preco_proprio ? String(anuncio.preco_proprio).replace('.', ',') : '')
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function salvar() {
    setSaving(true); setError(null)
    try { await erpJson(`/api/erp/ecommerce/anuncios/${anuncio.id}`, { method: 'PATCH', body: { produto_id: produto ? Number(produto.id) : null, preco_proprio: toNumber(preco) } }); onDone() }
    catch (e) { setError(errorMessage(e, 'Não foi possível salvar.')) } finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Ligar anúncio a um produto</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2"><p className="text-sm text-gray-600">{anuncio.titulo}{anuncio.sku ? ` · SKU ${anuncio.sku}` : ''}</p>
      <Field label="Produto do ERP"><CatalogPicker type="produto" label="Produto do ERP" value={produto} onChange={setProduto} placeholder="Nome, SKU ou código de barras" /></Field>
      <Field label="Preço só deste anúncio (opcional)"><input className={inputClass} inputMode="decimal" value={preco} onChange={e => setPreco(e.target.value)} placeholder="Vazio usa o preço do produto" /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label="Salvar" />
  </DialogContent></Dialog>
}

function Publicar({ lojas, onClose, onDone }: { lojas: { id: string; nome: string }[]; onClose: () => void; onDone: (texto: string) => void }) {
  const [loja, setLoja] = useState(lojas[0]?.id ?? ''), [produto, setProduto] = useState<Option | null>(null)
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function salvar() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/ecommerce/anuncios', { method: 'POST', body: { canal_id: Number(loja), produto_id: Number(produto!.id) } }); onDone('Produto publicado. O estoque certo chega à loja em até um minuto.') }
    catch (e) { setError(errorMessage(e, 'Não foi possível publicar.')) } finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Publicar produto na loja</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2"><p className="text-sm text-gray-600">Vão o nome, a descrição para a loja, as fotos, o preço e as medidas do cadastro. Produto com variações vai com todas elas.</p>
      <Field label="Loja"><NativeSelect label="Loja" value={loja} options={lojas} onChange={setLoja} /></Field><Field label="Produto"><CatalogPicker type="produto" label="Produto" value={produto} onChange={setProduto} /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label="Publicar" disabled={!loja || !produto} />
  </DialogContent></Dialog>
}
