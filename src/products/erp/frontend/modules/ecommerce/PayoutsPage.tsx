'use client'

import { useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpKpiCards, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpFilterBar, ErpMonthField, ErpSelectionAction, ErpSelectionBar, monthBounds } from '@/products/erp/frontend/components/ErpListControls'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import type { Plataforma } from '@/products/erp/shared/ecommerce'
import { DialogActions, DialogError, ErrorBanner, Field, NativeSelect, currency, dateLabel, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'
import { Aviso, LojaField, NomeLoja, Paginas, Tabela, endereco, useLista, useLojas, type LojasResposta } from './comum'

type Repasse = { pedido_id: string; numero: string; comprador: string | null; pedido_em: string; canal: string; plataforma: Plataforma; bruto: number; comissao: number; frete: number; outros: number; liquido: number; liberado_em: string | null; recebido_em: string | null; venda_id: string | null; venda_status: string | null }
type Resposta = { records: Repasse[]; hasMore: boolean; resumo: { todos: number; a_receber: number; recebido: number; valor_a_receber: number; valor_recebido: number; tarifas: number; bruto: number } }

// Repasses: quanto a loja descontou de cada pedido e o que já caiu na conta.
export function PayoutsPage() {
  const { can } = useErpAccess(), { data: lojas } = useLojas()
  const [mes, setMes] = useState(new Date()), [filtro, setFiltro] = useState({ canal: '', situacao: 'a_receber', pagina: 1 }), periodo = monthBounds(mes)
  const { data, loading, error, reload } = useLista<Resposta>(endereco('/api/erp/ecommerce/repasses', { ...filtro, inicio: periodo.start, fim: periodo.end }))
  const [marcados, setMarcados] = useState<Record<string, number>>({}), [recebendo, setRecebendo] = useState(false), [aviso, setAviso] = useState<string | null>(null), [falhas, setFalhas] = useState<string | null>(null)
  const mudar = (v: Partial<typeof filtro>) => { setMarcados({}); setFiltro(f => ({ ...f, pagina: 1, ...v })) }
  const pode = can('erp.financeiro.gerenciar') && can('erp.vendas.gerenciar'), r = data?.resumo, ids = Object.keys(marcados), soma = Object.values(marcados).reduce((a, b) => a + b, 0)
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Ecommerce" title="Repasses" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpFilterBar><ErpMonthField label="Pedidos de" month={mes} onChange={m => { setMes(m); mudar({}) }} /><LojaField lojas={lojas?.records} value={filtro.canal} onChange={canal => mudar({ canal })} /></ErpFilterBar>
    <ErpKpiCards activeId={filtro.situacao} onSelect={situacao => mudar({ situacao })} loading={loading && !data} cards={[
      { id: 'a_receber', label: 'A receber', value: currency(r?.valor_a_receber), count: r?.a_receber ?? 0, tone: 'warning' }, { id: 'recebido', label: 'Recebidos', value: currency(r?.valor_recebido), count: r?.recebido ?? 0, tone: 'success' },
      { id: 'todos', label: 'Todos', value: currency((r?.valor_a_receber ?? 0) + (r?.valor_recebido ?? 0)), count: r?.todos ?? 0 }]} />
    {r ? <p className="mx-5 my-3 px-3 text-sm text-gray-500 md:mx-8 lg:mx-10">No período, as lojas venderam {currency(r.bruto)} e descontaram {currency(r.tarifas)} em tarifas.</p> : null}
    <ErrorBanner error={error ?? falhas} />{aviso ? <Aviso>{aviso}</Aviso> : null}
    {ids.length ? <ErpSelectionBar count={ids.length}><span className="font-medium">{currency(soma)}</span><ErpSelectionAction onClick={() => setRecebendo(true)}>Receber</ErpSelectionAction></ErpSelectionBar> : null}
    <Tabela colunas={['', 'Pedido', 'Loja', 'Venda', 'Comissão', 'Frete', 'Outros', 'Líquido', 'Previsão', 'Recebido']} loading={loading} tem={Boolean(data?.records.length)} vazio="Nenhum repasse" vazioTexto="Os repasses aparecem quando a loja informa as tarifas do pedido.">
      {data?.records.map(x => <TableRow key={x.pedido_id}>
        <TableCell>{pode && !x.recebido_em && x.venda_status === 'confirmada' ? <input type="checkbox" className="size-4" aria-label={`Selecionar pedido ${x.numero}`} checked={x.pedido_id in marcados}
          onChange={e => setMarcados(m => { const n = { ...m }; if (e.target.checked) n[x.pedido_id] = x.liquido; else delete n[x.pedido_id]; return n })} /> : null}</TableCell>
        <TableCell className="font-medium">{x.numero}<span className="block text-xs font-normal text-gray-500">{dateLabel(x.pedido_em)} · {x.comprador}</span></TableCell><TableCell><NomeLoja nome={x.canal} plataforma={x.plataforma} /></TableCell>
        {[x.bruto, x.comissao, x.frete, x.outros].map((v, n) => <TableCell key={n} className="tabular-nums">{currency(v)}</TableCell>)}<TableCell className="font-medium tabular-nums">{currency(x.liquido)}</TableCell>
        <TableCell>{dateLabel(x.liberado_em)}</TableCell><TableCell>{dateLabel(x.recebido_em)}</TableCell>
      </TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.hasMore} onChange={pagina => { setMarcados({}); setFiltro(f => ({ ...f, pagina })) }} />
    {recebendo ? <Receber pedidos={ids.map(Number)} total={soma} contas={lojas?.opcoes.contas ?? []} onClose={() => setRecebendo(false)} onDone={(n, erros) => { setRecebendo(false); setMarcados({}); setAviso(n ? `${n} repasse(s) recebido(s).` : null); setFalhas(erros || null); reload() }} /> : null}
  </div>
}

function Receber({ pedidos, total, contas, onClose, onDone }: { pedidos: number[]; total: number; contas: LojasResposta['opcoes']['contas']; onClose: () => void; onDone: (n: number, erros: string) => void }) {
  const [conta, setConta] = useState(contas.length === 1 ? contas[0].id : ''), [data, setData] = useState(new Date().toLocaleDateString('en-CA'))
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null)
  async function salvar() {
    setSaving(true); setError(null)
    try {
      const r = await erpJson<{ recebidos: number; resultados: { numero: string; ok: boolean; mensagem: string }[] }>('/api/erp/ecommerce/repasses', { method: 'POST', body: { pedidos, conta_financeira_id: Number(conta), data } })
      onDone(r.recebidos, r.resultados.filter(x => !x.ok).map(x => `Pedido ${x.numero}: ${x.mensagem}`).join(' '))
    } catch (e) { setError(errorMessage(e, 'Não foi possível receber.')) } finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Receber {pedidos.length} repasse(s)</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2"><p className="text-sm text-gray-600">Entram {currency(total)} na conta. As contas a receber das vendas são baixadas pelo valor cheio, com as tarifas da loja como taxa.</p>
      <Field label="Conta que recebeu"><NativeSelect label="Conta que recebeu" value={conta} placeholder="Selecione" options={contas} onChange={setConta} /></Field><Field label="Data"><input type="date" className={inputClass} value={data} onChange={e => setData(e.target.value)} /></Field><DialogError error={error} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={saving} label="Receber" disabled={!conta || !data} />
  </DialogContent></Dialog>
}
