'use client'

import Link from 'next/link'
import { useState } from 'react'

import { TableCell, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import { ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { SITUACAO_ENTREGA, SITUACAO_PEDIDO, SITUACAO_PEDIDO_CANAL, type Plataforma, type SituacaoPedidoCanal } from '@/products/erp/shared/ecommerce'
import { ErrorBanner, currency, erpJson, errorMessage } from '../vendas/commercialUi'
import { Aviso, LojaField, NomeLoja, Paginas, Tabela, dataHora, endereco, useLista, useLojas } from './comum'

type Pedido = { id: string; numero: string; situacao: keyof typeof SITUACAO_PEDIDO; situacao_canal: SituacaoPedidoCanal; comprador: string | null; total: number; pedido_em: string; erro: string | null; aviso: string | null; venda_id: string | null; venda_numero: string | null
  entrega_status: keyof typeof SITUACAO_ENTREGA | null; canal: string; plataforma: Plataforma; itens: { titulo: string; quantidade: number }[]; estoque_do_canal: boolean; nota_enviada_em: string | null }
type Acao = 'tentar' | 'ignorar' | 'conferido' | 'reenviar_nota'
const FEITO: Record<Acao, string> = { tentar: 'atualizado', ignorar: 'ignorado', conferido: 'conferido', reenviar_nota: 'atualizado: a nota vai de novo para a loja' }
type Resposta = { records: Pedido[]; hasMore: boolean; resumo: { todos: number; erro: number; aguardando: number; importado: number } }

// Pedidos das lojas: cada um vira uma venda do ERP; o que não deu certo mostra o motivo.
export function StoreOrdersPage() {
  const { can } = useErpAccess(), confirmar = useErpConfirmation(), { data: lojas } = useLojas()
  const [filtro, setFiltro] = useState({ busca: '', canal: '', situacao: 'todos', pagina: 1 })
  const { data, loading, error, setError, reload } = useLista<Resposta>(endereco('/api/erp/ecommerce/pedidos', filtro))
  const [aviso, setAviso] = useState<string | null>(null), [ocupado, setOcupado] = useState<string | null>(null)
  const mudar = (v: Partial<typeof filtro>) => setFiltro(f => ({ ...f, pagina: 1, ...v }))
  async function agir(p: Pedido, acao: Acao) {
    if (acao === 'ignorar' && !await confirmar({ title: `Ignorar o pedido ${p.numero}?`, description: 'Ele não vira venda no ERP. Dá para importar depois, em Ações.', confirmLabel: 'Ignorar' })) return
    setOcupado(p.id); setError(null); setAviso(null)
    try { await erpJson(`/api/erp/ecommerce/pedidos/${p.id}`, { method: 'POST', body: { acao } }); setAviso(`Pedido ${p.numero} ${FEITO[acao]}.`); reload() }
    catch (e) { const m = errorMessage(e, 'Não foi possível concluir.'); reload(); setTimeout(() => setError(m), 0) } finally { setOcupado(null) }
  }
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Ecommerce" title="Pedidos das lojas" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpFilterBar><ErpSearchField value={filtro.busca} onChange={busca => mudar({ busca })} label="Pesquisar pedidos" placeholder="Número, comprador ou venda" /><LojaField lojas={lojas?.records} value={filtro.canal} onChange={canal => mudar({ canal })} /></ErpFilterBar>
    <ErpKpiCards countOnly activeId={filtro.situacao} onSelect={situacao => mudar({ situacao })} loading={loading && !data} cards={[
      { id: 'erro', label: 'Precisam de atenção', value: '', count: data?.resumo.erro ?? 0, tone: 'danger' }, { id: 'aguardando', label: 'Aguardando pagamento', value: '', count: data?.resumo.aguardando ?? 0, tone: 'warning' },
      { id: 'importado', label: 'Viraram venda', value: '', count: data?.resumo.importado ?? 0, tone: 'success' }, { id: 'todos', label: 'Todos', value: '', count: data?.resumo.todos ?? 0 }]} />
    <ErrorBanner error={error} />{aviso ? <Aviso>{aviso}</Aviso> : null}
    <Tabela colunas={['Pedido', 'Loja', 'Comprador', 'Itens', 'Total', 'Na loja', 'No ERP', '']} loading={loading} tem={Boolean(data?.records.length)} vazio="Nenhum pedido"
      vazioTexto={lojas && !lojas.records.length ? 'Conecte uma loja na aba Lojas para os pedidos chegarem aqui.' : 'Os pedidos aparecem aqui em até alguns minutos.'}>
      {data?.records.map(p => <TableRow key={p.id}>
        <TableCell className="font-medium">{p.numero}<span className="block text-xs font-normal text-gray-500">{dataHora(p.pedido_em)}</span></TableCell>
        <TableCell><NomeLoja nome={p.canal} plataforma={p.plataforma} /></TableCell>
        <TableCell>{p.comprador || '—'}</TableCell>
        <TableCell className="max-w-[260px] whitespace-normal text-[13px]">{p.itens?.slice(0, 2).map((i, n) => <span key={n} className="block">{i.quantidade} × {i.titulo}</span>)}{(p.itens?.length ?? 0) > 2 ? <span className="text-gray-500">e mais {p.itens.length - 2}</span> : null}</TableCell>
        <TableCell className="tabular-nums">{currency(p.total)}</TableCell>
        <TableCell>{SITUACAO_PEDIDO_CANAL[p.situacao_canal]}{p.estoque_do_canal ? <span className="block text-xs text-gray-500">Enviado pelo centro da loja</span> : null}</TableCell>
        <TableCell className="max-w-[300px] whitespace-normal">{p.venda_id ? <Link className="font-medium text-[#245ea6] hover:underline" href={`/erp/vendas/pedidos?venda=${p.venda_id}`}>Venda {p.venda_numero ?? p.venda_id}</Link> : <ErpStatusBadge status={p.situacao} label={SITUACAO_PEDIDO[p.situacao]} tone={p.situacao === 'aguardando' ? 'warning' : 'default'} />}
          {p.venda_id && p.entrega_status && p.situacao !== 'cancelado' ? <span className="block text-xs text-gray-500">{SITUACAO_ENTREGA[p.entrega_status]}</span> : null}{p.venda_id && p.situacao === 'cancelado' ? <span className="block text-xs text-gray-500">Cancelada</span> : null}
          {p.erro ? <span className="mt-1 block text-[13px] text-rose-700">{p.erro}</span> : null}{p.aviso ? <span className="mt-1 block text-[13px] text-amber-700">{p.aviso}</span> : null}</TableCell>
        <TableCell className="text-right">{can('erp.vendas.gerenciar') ? <ErpRowActions items={[{ label: p.situacao === 'ignorado' ? 'Importar' : p.erro ? 'Tentar de novo' : 'Atualizar', disabled: ocupado !== null, onClick: () => void agir(p, 'tentar') },
          Boolean(p.aviso) && { label: 'Já conferi', onClick: () => void agir(p, 'conferido') }, Boolean(p.venda_id) && Boolean(p.nota_enviada_em) && ['pago', 'enviado'].includes(p.situacao_canal) && { label: 'Enviar nota de novo', onClick: () => void agir(p, 'reenviar_nota') },
          !p.venda_id && p.situacao !== 'ignorado' && p.situacao !== 'cancelado' && { label: 'Ignorar', onClick: () => void agir(p, 'ignorar') }]} /> : null}</TableCell>
      </TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.hasMore} onChange={pagina => setFiltro(f => ({ ...f, pagina }))} />
  </div>
}
