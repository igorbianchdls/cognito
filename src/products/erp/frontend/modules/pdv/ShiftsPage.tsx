'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Printer } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { TableCell, TableRow } from '@/components/ui/table'
import { ErpActionBar, ErpFilterBar, ErpRowActions, ErpSegmentedField, ErpSelectField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import type { CaixaPdv, TurnoPdv } from '@/products/erp/shared/pdv'
import { Paginas, Tabela, dataHora, endereco, useLista } from '../ecommerce/comum'
import { CatalogPicker, DialogError, ErrorBanner, currency, erpJson, errorMessage, type Option } from '../vendas/commercialUi'
import { CloseShiftDialog, TabelaConferencia, type TurnoDetalhado } from './CloseShiftDialog'
import { nomeForma } from './comum'
import { imprimirFechamento } from './recibo'

export function ShiftsPage() {
  const router = useRouter(), [filtro, setFiltro] = useState({ situacao: '', caixa: '', pagina: 1 }), { data, loading, error, reload } = useLista<{ registros: TurnoPdv[]; tem_mais: boolean }>(endereco('/api/erp/pdv/turnos', filtro))
  const { data: caixas } = useLista<{ registros: CaixaPdv[] }>('/api/erp/pdv/caixas'), [aberto, setAberto] = useState<string | null>(null), [fechando, setFechando] = useState<TurnoPdv | null>(null)
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Frente de caixa" title="Turnos" menuItems={[{ label: 'Atualizar dados', onSelect: reload }]} />
    <ErpActionBar actions={[{ label: 'Abrir a tela do caixa', primary: true, onClick: () => router.push('/pdv') }]} />
    <ErpFilterBar><ErpSegmentedField label="Situação" value={filtro.situacao} options={[['', 'Todos'], ['aberto', 'Abertos'], ['fechado', 'Fechados']]} onChange={situacao => setFiltro({ ...filtro, situacao, pagina: 1 })} />
      {(caixas?.registros.length ?? 0) > 1 ? <ErpSelectField label="Caixa" allLabel="Todos" value={filtro.caixa} options={caixas!.registros.map(c => [c.id, c.nome])} onChange={caixa => setFiltro({ ...filtro, caixa, pagina: 1 })} /> : null}</ErpFilterBar>
    <ErrorBanner error={error} />
    <Tabela colunas={['Caixa', 'Operador', 'Abertura', 'Fechamento', 'Vendas', 'Total', 'Diferença', 'Situação', '']} loading={loading} tem={Boolean(data?.registros.length)} vazio="Nenhum turno" vazioTexto="O turno começa quando alguém abre o caixa na tela de venda.">
      {data?.registros.map(t => <TableRow key={t.id}><TableCell><button type="button" className="font-medium text-[#245ea6] hover:underline" onClick={() => setAberto(t.id)}>{t.caixa}</button></TableCell><TableCell>{t.operador}</TableCell><TableCell>{dataHora(t.aberto_em)}</TableCell><TableCell>{dataHora(t.fechado_em)}</TableCell>
        <TableCell className="tabular-nums">{t.vendas}</TableCell><TableCell className="font-medium tabular-nums">{currency(t.total)}</TableCell><TableCell className={`tabular-nums ${t.diferenca ? 'font-medium text-red-700' : ''}`}>{t.diferenca === null ? '—' : currency(t.diferenca)}</TableCell>
        <TableCell><ErpStatusBadge status={t.situacao} label={t.situacao === 'aberto' ? 'Aberto' : 'Fechado'} tone={t.situacao === 'aberto' ? 'success' : 'default'} /></TableCell>
        <TableCell className="text-right"><ErpRowActions items={[{ label: 'Ver detalhes', onClick: () => setAberto(t.id) }, { label: 'Ver vendas', onClick: () => router.push(`/erp/pdv/vendas-caixa?turno=${t.id}`) }, t.situacao === 'aberto' && { label: 'Fechar o caixa', onClick: () => setFechando(t) }]} /></TableCell></TableRow>)}
    </Tabela>
    <Paginas pagina={filtro.pagina} hasMore={data?.tem_mais} onChange={pagina => setFiltro({ ...filtro, pagina })} />
    {aberto ? <Detalhes id={aberto} onClose={() => { setAberto(null); reload() }} /> : null}
    {fechando ? <CloseShiftDialog turno={fechando.id} titulo={fechando.caixa} onClose={() => setFechando(null)} onDone={() => { setFechando(null); reload() }} /> : null}
  </div>
}

function Detalhes({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useLista<TurnoDetalhado>(`/api/erp/pdv/turnos/${id}`), dinheiro = data?.conferencia.find(l => l.tipo === 'dinheiro'), t = data?.turno
  const [categoria, setCategoria] = useState<Option | null>(null), [erro, setErro] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  async function lancar() {
    setSalvando(true); setErro(null)
    try { await erpJson(`/api/erp/pdv/turnos/${id}/diferenca`, { method: 'POST', body: { categoria_id: Number(categoria!.id) } }); reload() } catch (e) { setErro(errorMessage(e, 'Não foi possível lançar.')) } finally { setSalvando(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>{t ? `${t.caixa}: ${t.operador}` : 'Turno'}</DialogTitle></DialogHeader>
    {!data || !t ? error ? <DialogError error={error} /> : <Loader2 className="mx-auto my-6 size-5 animate-spin" /> : <div className="grid gap-5 text-sm">
      <p className="text-gray-600">Aberto em {dataHora(t.aberto_em)} com {currency(t.valor_abertura)}{t.valor_anterior !== null && t.valor_anterior !== t.valor_abertura ? ` (o fechamento anterior deixou ${currency(t.valor_anterior)})` : ''}.{t.justificativa_abertura ? ` Motivo: ${t.justificativa_abertura}.` : ''}{t.fechado_em ? ` Fechado em ${dataHora(t.fechado_em)} por ${t.fechado_por}.` : ''}{t.observacao ? ` Observação: ${t.observacao}` : ''}</p>
      {data.pendencias.desfazendo || data.pendencias.notas || data.pendencias.estornos ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">A resolver: {[data.pendencias.notas && `${data.pendencias.notas} nota(s) não emitida(s)`, data.pendencias.estornos && `${data.pendencias.estornos} estorno(s) a confirmar`, data.pendencias.desfazendo && `${data.pendencias.desfazendo} cancelamento(s) pela metade`].filter(Boolean).join(', ')}.</p> : null}
      {data.conferencia.length ? <TabelaConferencia linhas={data.conferencia} /> : data.esperado ? <div><h3 className="mb-1 font-medium">Esperado agora</h3>{data.esperado.map(l => <p key={l.tipo} className="flex justify-between border-b py-1.5"><span>{nomeForma(l.tipo)}</span><span className="tabular-nums">{currency(l.esperado)}</span></p>)}</div> : null}
      {dinheiro?.diferenca ? dinheiro.pagamento_ajuste_id ? <p className="text-gray-600">A diferença em dinheiro já foi lançada no financeiro.</p> : <section className="grid gap-3 rounded-md border p-4"><h3 className="font-medium">{dinheiro.diferenca < 0 ? 'Falta' : 'Sobra'} de {currency(Math.abs(dinheiro.diferenca))} em dinheiro</h3>
        <p className="text-gray-600">Lance no financeiro para o saldo da conta do caixa bater com a gaveta.</p><CatalogPicker type="categoria" categoryType={dinheiro.diferenca < 0 ? 'despesa' : 'receita'} label="Categoria do lançamento" value={categoria} onChange={setCategoria} /><DialogError error={erro} />
        <Button className="w-fit" disabled={!categoria || salvando} onClick={() => void lancar()}>{salvando ? <Loader2 className="size-4 animate-spin" /> : null}Lançar no financeiro</Button></section> : null}
      <div><h3 className="mb-1 font-medium">Sangrias e suprimentos</h3>{data.movimentos.length ? data.movimentos.map(m => <p key={m.id} className="flex justify-between gap-3 border-b py-1.5"><span>{dataHora(m.criado_em)} · {m.tipo === 'sangria' ? 'Sangria' : 'Suprimento'}: {m.motivo}</span><span className="tabular-nums">{m.tipo === 'sangria' ? '−' : '+'} {currency(m.valor)}</span></p>) : <p className="text-gray-500">Nenhum.</p>}</div>
      {t.situacao === 'fechado' ? <Button variant="outline" className="w-fit" onClick={() => imprimirFechamento(data)}><Printer className="size-4" />Imprimir resumo</Button> : null}
    </div>}
  </DialogContent></Dialog>
}
