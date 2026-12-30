'use client'

import { useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { SITUACAO_ENTREGA, type Plataforma } from '@/products/erp/shared/ecommerce'
import { DialogActions, DialogError, ErrorBanner, Field, NativeSelect, dateLabel, erpJson, errorMessage, inputClass, type Option } from '../vendas/commercialUi'
import { Aviso, LojaField, Paginas, Tabela, endereco, useLista, useLojas } from './comum'

type Situacao = 'pendente' | 'separado' | 'despachado' | 'entregue' | 'retirado'
type Venda = { id: string; numero: string | null; data: string; cliente: string; entrega_status: Situacao; codigo_rastreio: string | null; url_rastreio: string | null; transportadora_id: string | null; transportadora: string | null
  endereco: Record<string, string | null> | null; pedido_id: string | null; pedido_numero: string | null; canal: string | null; plataforma: Plataforma | null; envio_pelo_canal: boolean; itens: { descricao: string; quantidade: number; sku: string | null }[] | null }
type Resposta = { records: Venda[]; hasMore: boolean; resumo: Record<Situacao, number>; transportadoras: Option[] }
const linhaEndereco = (e: Venda['endereco']) => e?.logradouro ? [[e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro, [e.cidade, e.uf].filter(Boolean).join('/'), e.cep].filter(Boolean).join(' · ') : 'Sem endereço'

// Expedição: o que separar e enviar, das lojas e das vendas lançadas no ERP.
export function ShippingPage() {
  const { can } = useErpAccess(), { data: lojas } = useLojas()
  const [filtro, setFiltro] = useState({ busca: '', canal: '', situacao: 'pendente', pagina: 1 })
  const { data, loading, error, setError, reload } = useLista<Resposta>(endereco('/api/erp/ecommerce/expedicao', filtro))
  const [enviando, setEnviando] = useState<Venda | null>(null), [aviso, setAviso] = useState<string | null>(null)
  const mudar = (v: Partial<typeof filtro>) => setFiltro(f => ({ ...f, pagina: 1, ...v }))
  async function marcar(v: Venda, situacao: Situacao) {
    setError(null); setAviso(null)
    try { await erpJson(`/api/erp/ecommerce/expedicao/${v.id}`, { method: 'PATCH', body: { situacao } }); setAviso(`Venda ${v.numero ?? v.id}: ${SITUACAO_ENTREGA[situacao].toLowerCase()}.`); reload() }
    catch (e) { setError(errorMessage(e, 'Não foi possível mudar a situação.')) }
  }
  const s = data?.resumo
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Ecommerce" title="Expedição" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpFilterBar><ErpSearchField value={filtro.busca} onChange={busca => mudar({ busca })} label="Pesquisar entregas" placeholder="Venda, pedido, cliente ou rastreio" /><LojaField lojas={lojas?.records} value={filtro.canal} onChange={canal => mudar({ canal })} /></ErpFilterBar>
    <ErpKpiCards countOnly activeId={filtro.situacao} onSelect={situacao => mudar({ situacao })} loading={loading && !data} cards={[
      { id: 'pendente', label: 'A separar', value: '', count: s?.pendente ?? 0, tone: 'warning' }, { id: 'separado', label: 'Separadas', value: '', count: s?.separado ?? 0, tone: 'info' }, { id: 'despachado', label: 'Despachadas', value: '', count: s?.despachado ?? 0 },
      { id: 'entregue', label: 'Entregues', value: '', count: s?.entregue ?? 0, tone: 'success' }, { id: 'retirado', label: 'Retiradas', value: '', count: s?.retirado ?? 0 }]} />
    <ErrorBanner error={error} />{aviso ? <Aviso>{aviso}</Aviso> : null}
    <Tabela colunas={['Venda', 'Cliente e endereço', 'Itens', 'Envio', '']} loading={loading} tem={Boolean(data?.records.length)} vazio="Nada aqui" vazioTexto="As vendas de produtos confirmadas aparecem aqui para separar e enviar.">
      {data?.records.map(v => <TableRow key={v.id}>
        <TableCell className="font-medium">{v.numero ?? v.id}<span className="block text-xs font-normal text-gray-500">{dateLabel(v.data)}</span>{v.canal ? <span className="block text-xs font-normal text-gray-500">{v.canal} · {v.pedido_numero}</span> : null}</TableCell>
        <TableCell className="max-w-[340px] whitespace-normal">{v.cliente}<span className="block text-xs text-gray-500">{linhaEndereco(v.endereco)}</span></TableCell>
        <TableCell className="max-w-[300px] whitespace-normal text-[13px]">{v.itens?.map((i, n) => <span key={n} className="block">{Number(i.quantidade)} × {i.descricao}{i.sku ? <span className="text-gray-500"> ({i.sku})</span> : null}</span>)}</TableCell>
        <TableCell>{v.envio_pelo_canal ? `Transporte da loja` : v.transportadora ?? '—'}{v.codigo_rastreio ? <span className="block text-xs">{v.url_rastreio ? <a className="text-[#245ea6] hover:underline" href={v.url_rastreio} target="_blank" rel="noreferrer">{v.codigo_rastreio}</a> : v.codigo_rastreio}</span> : null}</TableCell>
        <TableCell className="text-right"><ErpRowActions items={[
          v.envio_pelo_canal && Boolean(v.pedido_id) && ['pendente', 'separado'].includes(v.entrega_status) && { label: 'Imprimir etiqueta', onClick: () => window.open(`/api/erp/ecommerce/pedidos/${v.pedido_id}/etiqueta`, '_blank', 'noopener') },
          can('erp.vendas.gerenciar') && v.entrega_status === 'pendente' && { label: 'Marcar como separada', onClick: () => void marcar(v, 'separado') },
          can('erp.vendas.gerenciar') && ['pendente', 'separado'].includes(v.entrega_status) && { label: 'Despachar', onClick: () => setEnviando(v) },
          can('erp.vendas.gerenciar') && ['pendente', 'separado'].includes(v.entrega_status) && !v.envio_pelo_canal && { label: 'Cliente retirou', onClick: () => void marcar(v, 'retirado') },
          can('erp.vendas.gerenciar') && v.entrega_status === 'despachado' && { label: 'Marcar como entregue', onClick: () => void marcar(v, 'entregue') },
          can('erp.vendas.gerenciar') && v.entrega_status === 'despachado' && { label: 'Alterar rastreio', onClick: () => setEnviando(v) },
          can('erp.vendas.gerenciar') && v.entrega_status === 'separado' && { label: 'Voltar para a separar', onClick: () => void marcar(v, 'pendente') },
        ]} /></TableCell>
      </TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.hasMore} onChange={pagina => setFiltro(f => ({ ...f, pagina }))} />
    {enviando ? <Despachar venda={enviando} transportadoras={data?.transportadoras ?? []} onClose={() => setEnviando(null)} onDone={() => { setEnviando(null); setAviso(`Venda ${enviando.numero ?? enviando.id} despachada.`); reload() }} /> : null}
  </div>
}

function Despachar({ venda, transportadoras, onClose, onDone }: { venda: Venda; transportadoras: Option[]; onClose: () => void; onDone: () => void }) {
  const [rastreio, setRastreio] = useState(venda.codigo_rastreio ?? ''), [link, setLink] = useState(venda.url_rastreio ?? ''), [transportadora, setTransportadora] = useState(venda.transportadora_id ?? '')
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function salvar() {
    setSaving(true); setError(null)
    try { await erpJson(`/api/erp/ecommerce/expedicao/${venda.id}`, { method: 'PATCH', body: { situacao: 'despachado', codigo_rastreio: rastreio, url_rastreio: link, transportadora_id: transportadora ? Number(transportadora) : null } }); onDone() }
    catch (e) { setError(errorMessage(e, 'Não foi possível despachar.')) } finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Despachar venda {venda.numero ?? venda.id}</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2"><p className="text-sm text-gray-600">O estoque sai agora{venda.pedido_id && !venda.envio_pelo_canal ? ' e o rastreio é enviado à loja, que avisa o comprador' : ''}.</p>
      <Field label="Transportadora"><NativeSelect label="Transportadora" value={transportadora} placeholder="Não informar" options={transportadoras} onChange={setTransportadora} /></Field>
      <Field label="Código de rastreio"><input className={inputClass} maxLength={80} value={rastreio} onChange={e => setRastreio(e.target.value)} /></Field>
      <Field label="Link de rastreio"><input className={inputClass} maxLength={500} placeholder="https://" value={link} onChange={e => setLink(e.target.value)} /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label={venda.entrega_status === 'despachado' ? 'Salvar' : 'Despachar'} />
  </DialogContent></Dialog>
}
