'use client'

import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpFilterBar, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import type { EventoPdv } from '@/products/erp/shared/pdv'
import { Paginas, Tabela, dataHora, endereco, useLista } from '../ecommerce/comum'
import { ErrorBanner, erpJson, errorMessage } from '../vendas/commercialUi'
import { EVENTOS, resumoDoEvento } from './comum'

const SITUACAO: Record<string, [string, 'default' | 'success' | 'warning' | 'danger']> = { aguardando: ['Aguardando', 'warning'], autorizado: ['Autorizado', 'success'], usado: ['Autorizado e usado', 'success'], recusado: ['Recusado', 'danger'], expirado: ['Venceu', 'default'] }

// O supervisor responde aqui, do próprio celular ou computador, aos pedidos do caixa. Embaixo, o histórico.
export function AuthorizationsPage() {
  const pedidos = useLista<{ registros: EventoPdv[] }>('/api/erp/pdv/eventos?aguardando=1'), [filtro, setFiltro] = useState({ tipo: '', pagina: 1 }), historico = useLista<{ registros: EventoPdv[]; tem_mais: boolean }>(endereco('/api/erp/pdv/eventos', filtro))
  const [erro, setErro] = useState<string | null>(null), [decidindo, setDecidindo] = useState<string | null>(null), atualizar = pedidos.reload
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) atualizar() }, 5000); return () => clearInterval(timer) }, [atualizar])
  async function decidir(e: EventoPdv, autorizar: boolean) {
    setDecidindo(e.id); setErro(null)
    try { await erpJson(`/api/erp/pdv/autorizacoes/${e.id}`, { method: 'POST', body: { autorizar } }) } catch (x) { setErro(errorMessage(x, 'Não foi possível responder.')) }
    setDecidindo(null); atualizar(); historico.reload()
  }
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Frente de caixa" title="Autorizações e histórico" menuItems={[{ label: 'Atualizar dados', onSelect: () => { atualizar(); historico.reload() } }]} />
    <ErrorBanner error={erro ?? pedidos.error ?? historico.error} />
    <section aria-label="Pedidos aguardando" className="grid gap-3 px-5 py-5 md:px-8 lg:px-10"><h2 className="text-[15px] font-semibold">Aguardando a sua resposta</h2>
      {pedidos.data?.registros.length ? pedidos.data.registros.map(e => <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 p-4"><div className="min-w-[220px] flex-1"><p className="font-medium">{EVENTOS[e.tipo] ?? e.tipo}{e.venda ? ` ${e.venda}` : ''}</p><p className="text-sm text-gray-700">{resumoDoEvento(e)}</p><p className="text-xs text-gray-500">{e.pessoa}, {e.caixa} · {dataHora(e.criado_em)}</p></div>
        <Button variant="outline" disabled={decidindo !== null} onClick={() => void decidir(e, false)}>Recusar</Button><Button disabled={decidindo !== null} onClick={() => void decidir(e, true)}>Autorizar</Button></div>) : <p className="text-sm text-gray-500">Nenhum pedido agora. Esta página se atualiza sozinha.</p>}
    </section>
    <ErpFilterBar><ErpSelectField label="Histórico de" allLabel="Tudo" value={filtro.tipo} options={Object.entries(EVENTOS)} onChange={tipo => setFiltro({ tipo, pagina: 1 })} /></ErpFilterBar>
    <Tabela colunas={['Quando', 'O quê', 'Detalhes', 'Quem', 'Autorização']} loading={historico.loading} tem={Boolean(historico.data?.registros.length)} vazio="Nada registrado" vazioTexto="Descontos, cancelamentos, devoluções, sangrias e itens retirados aparecem aqui.">
      {historico.data?.registros.map(e => <TableRow key={e.id}><TableCell className="whitespace-nowrap">{dataHora(e.criado_em)}</TableCell><TableCell className="font-medium">{EVENTOS[e.tipo] ?? e.tipo}{e.venda ? <span className="block text-xs font-normal text-gray-500">{e.venda}</span> : null}</TableCell><TableCell className="max-w-md whitespace-normal">{resumoDoEvento(e)}</TableCell><TableCell>{e.pessoa}<span className="block text-xs text-gray-500">{e.caixa}</span></TableCell>
        <TableCell>{e.decidido_por || SITUACAO[e.situacao] ? <>{SITUACAO[e.situacao] ? <ErpStatusBadge status={e.situacao} label={SITUACAO[e.situacao][0]} tone={SITUACAO[e.situacao][1]} /> : null}{e.decidido_por ? <span className="block text-xs text-gray-500">{e.decidido_por}</span> : null}</> : '—'}</TableCell></TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={historico.data?.tem_mais} onChange={pagina => setFiltro({ ...filtro, pagina })} />
  </div>
}
