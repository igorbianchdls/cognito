'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import type { DevolverVenda, NotaPdv, PedirAutorizacao, TurnoPdv, VendaDoPdv } from '@/products/erp/shared/pdv'
import { dataHora, endereco, useLista } from '../ecommerce/comum'
import { DialogError, Field, NativeSelect, currency, erpJson, errorMessage, inputClass, toNumber, useCommercialMutation } from '../vendas/commercialUi'
import { EsperaAutorizacao, NOTA, codigoDoErro, imprimir, nomeForma, quantidade } from './comum'
import { imprimirComprovante } from './recibo'

export type VendaDetalhada = {
  venda: VendaDoPdv; itens: { id: string; descricao: string; quantidade: number; preco: number; desconto: number; total: number; devolvido: number }[]; estornos: { id: string; valor: number; forma: string | null }[]
  cliente_identificado: boolean; loja: { nome: string | null; cnpj: string | null }
}

/** As vendas do turno, na tela do caixa. */
export function SalesDialog({ turno, supervisor, onClose }: { turno: string; supervisor: boolean; onClose: () => void }) {
  const [busca, setBusca] = useState(''), [aberta, setAberta] = useState<string | null>(null), { data, loading, error, reload } = useLista<{ registros: VendaDoPdv[]; tem_mais: boolean }>(endereco('/api/erp/pdv/vendas', { turno: busca.trim() ? undefined : turno, busca: busca.trim() }))
  if (aberta) return <SaleDialog id={aberta} supervisor={supervisor} turnoProprio onClose={() => { setAberta(null); reload() }} />
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Últimas vendas</DialogTitle></DialogHeader>
    <input autoFocus aria-label="Procurar venda" className={inputClass} placeholder="Número ou cliente (procura também em outros turnos)" value={busca} onChange={e => setBusca(e.target.value)} /><DialogError error={error} />
    {data?.registros.length ? <ul className="divide-y rounded-md border">{data.registros.map(v => <li key={v.id}><button type="button" className="flex w-full items-center gap-3 px-3 py-3 text-left text-sm hover:bg-[#f4f4f1]" onClick={() => setAberta(v.id)}>
      <span className="min-w-0 flex-1"><span className="block font-medium">{v.numero}</span><span className="block truncate text-gray-500">{dataHora(v.criado_em)} · {v.cliente}</span></span><Situacao venda={v} /><strong className="w-24 text-right tabular-nums">{currency(v.total)}</strong></button></li>)}</ul>
      : loading ? <Loader2 className="mx-auto my-6 size-5 animate-spin" /> : <p className="py-6 text-center text-sm text-gray-500">Nenhuma venda encontrada.</p>}
  </DialogContent></Dialog>
}

export function Situacao({ venda: v }: { venda: VendaDoPdv }) {
  const [texto, tom] = v.status === 'cancelada' ? [v.estornos_pendentes ? 'Estorno a confirmar' : 'Cancelada', v.estornos_pendentes ? 'warning' : 'default'] as const : v.desfazer_etapa && v.desfazer_etapa !== 'concluido' ? ['Cancelamento pela metade', 'danger'] as const
    : v.estornos_pendentes ? ['Estorno a confirmar', 'warning'] as const : v.nota.situacao !== 'emitida' ? [NOTA[v.nota.situacao].nome, NOTA[v.nota.situacao].tom] as const : v.devolvido ? ['Com devolução', 'default'] as const : ['Nota emitida', 'success'] as const
  return <ErpStatusBadge status={texto} label={texto} tone={tom} />
}

type Acao = 'cancelar' | 'devolver' | null
export function SaleDialog({ id, supervisor, turnoProprio, onClose }: { id: string; supervisor: boolean; turnoProprio?: boolean; onClose: () => void }) {
  const { data, error, reload } = useLista<VendaDetalhada>(`/api/erp/pdv/vendas/${id}`), { data: abertos } = useLista<{ registros: TurnoPdv[] }>('/api/erp/pdv/turnos?situacao=aberto')
  const [acao, setAcao] = useState<Acao>(null), [fazendo, setFazendo] = useState(false), [erro, setErro] = useState<string | null>(null), [aviso, setAviso] = useState<string | null>(null)
  async function agir(fn: () => Promise<string | null>) {
    setFazendo(true); setErro(null); setAviso(null)
    try { setAviso(await fn()); reload() } catch (e) { setErro(errorMessage(e, 'Não foi possível concluir.')) } finally { setFazendo(false) }
  }
  const nota = () => agir(async () => { const n = await erpJson<NotaPdv>(`/api/erp/pdv/vendas/${id}/nota`, { method: 'POST' }); return `Nota: ${NOTA[n.situacao].nome.toLowerCase()}.${n.mensagem ? ` ${n.mensagem}` : ''}` })
  const cupom = () => agir(async () => { imprimir({ url: `/api/erp/pdv/vendas/${id}/cupom` }); await erpJson('/api/erp/pdv/eventos', { method: 'POST', body: { tipo: 'reimpressao', venda_id: Number(id) } }).catch(() => undefined); return null })
  const v = data?.venda, metade = Boolean(v?.desfazer_etapa && v.desfazer_etapa !== 'concluido' && v.status !== 'cancelada'), ativa = v && v.status !== 'cancelada' && !metade
  return <Dialog open onOpenChange={x => { if (!x) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Venda {v?.numero ?? ''}</DialogTitle></DialogHeader>
    {!data || !v ? error ? <DialogError error={error} /> : <Loader2 className="mx-auto my-6 size-5 animate-spin" /> : <div className="grid gap-4 text-sm">
      <p className="flex flex-wrap items-center gap-2 text-gray-600">{dataHora(v.criado_em)} · {v.cliente} · {v.caixa}, {v.operador} <Situacao venda={v} /></p>
      <table className="w-full"><tbody>{data.itens.map(i => <tr key={i.id} className="border-b"><td className="py-2">{quantidade(i.quantidade)} × {i.descricao}{i.devolvido ? <span className="block text-xs text-amber-700">{quantidade(i.devolvido)} devolvido(s)</span> : null}</td><td className="text-right tabular-nums">{currency(i.total)}</td></tr>)}
        <tr><td className="py-2 font-medium">Total</td><td className="text-right text-base font-semibold tabular-nums">{currency(v.total)}</td></tr>
        {v.formas.map((f, i) => <tr key={i} className="text-gray-600"><td>{nomeForma(f.tipo)}{f.parcelas > 1 ? ` em ${f.parcelas}x` : ''}</td><td className="text-right tabular-nums">{currency(f.valor)}</td></tr>)}
        {v.troco ? <tr className="text-gray-600"><td>Troco</td><td className="text-right tabular-nums">{currency(v.troco)}</td></tr> : null}</tbody></table>
      {v.nota.mensagem ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">{v.nota.mensagem}</p> : null}
      {data.estornos.map(e => <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950"><span className="flex-1">Devolva {currency(e.valor)}{e.forma ? ` (${e.forma})` : ''} na maquininha ou no banco. Depois confirme aqui.</span>
        <Button size="sm" variant="outline" disabled={fazendo} onClick={() => void agir(async () => { await erpJson(`/api/erp/pdv/vendas/${id}/estorno`, { method: 'POST', body: { pagamento_id: Number(e.id) } }); return 'Estorno confirmado.' })}>Já devolvi</Button></div>)}
      {aviso ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-emerald-800">{aviso}</p> : null}<DialogError error={erro} />
      {acao === 'devolver' ? <Devolver data={data} supervisor={supervisor} turnos={turnoProprio ? null : abertos?.registros ?? []} onCancel={() => setAcao(null)} onDone={texto => { setAcao(null); setAviso(texto); reload() }} />
        : acao === 'cancelar' || (metade && acao !== null) ? <Cancelar data={data} metade={metade} supervisor={supervisor} turnos={turnoProprio ? null : abertos?.registros ?? []} onCancel={() => setAcao(null)} onDone={texto => { setAcao(null); setAviso(texto); reload() }} />
        : <div className="flex flex-wrap gap-2">
          {v.nota.tem_cupom ? <Button variant="outline" disabled={fazendo} onClick={() => void cupom()}>Imprimir cupom</Button> : <Button variant="outline" onClick={() => void agir(async () => { await imprimirComprovante(id); return null })}>Comprovante sem valor fiscal</Button>}
          {ativa && v.nota.situacao !== 'emitida' ? <Button variant="outline" disabled={fazendo} onClick={() => void nota()}>{fazendo ? <Loader2 className="size-4 animate-spin" /> : null}{v.nota.situacao === 'sem_nota' ? 'Emitir a nota' : 'Tentar a nota de novo'}</Button> : null}
          {ativa ? <Button variant="outline" onClick={() => setAcao('devolver')}>Devolver itens</Button> : null}
          {ativa && !v.devolvido ? <Button variant="outline" className="text-red-700" onClick={() => setAcao('cancelar')}>Cancelar a venda</Button> : metade ? <Button onClick={() => setAcao('cancelar')}>Continuar o cancelamento</Button> : null}
        </div>}
    </div>}
  </DialogContent></Dialog>
}

type Etapa = { data: VendaDetalhada; supervisor: boolean; turnos: TurnoPdv[] | null; onCancel: () => void; onDone: (texto: string) => void }
/** De qual gaveta sai o dinheiro, quando a gestão cancela ou devolve fora da tela do caixa. */
function EscolherTurno({ turnos, valor, onChange }: { turnos: TurnoPdv[] | null; valor: string; onChange: (id: string) => void }) {
  if (!turnos) return null
  return turnos.length ? <div className="grid gap-1.5"><span className="text-xs font-medium text-gray-600">Caixa de onde sai o dinheiro</span><NativeSelect label="Caixa de onde sai o dinheiro" value={valor} placeholder="Selecione" options={turnos.map(t => ({ id: t.id, nome: `${t.caixa} (${t.operador})` }))} onChange={onChange} /></div>
    : <p className="text-amber-800">Abra um caixa antes: a devolução precisa sair de um turno aberto.</p>
}
/** Refaz a ação com a autorização; se ela não valer mais, volta a pedir. */
function useAutorizada(acao: (autorizacao?: number) => Promise<string>, onDone: (texto: string) => void) {
  const [pedindo, setPedindo] = useState(false), [erro, setErro] = useState<string | null>(null), [fazendo, setFazendo] = useState(false)
  async function fazer(autorizacao?: number) {
    setFazendo(true); setErro(null)
    try { onDone(await acao(autorizacao)) }
    catch (e) { setPedindo(codigoDoErro(e) === 'AUTHORIZATION_REQUIRED'); setErro(codigoDoErro(e) === 'AUTHORIZATION_REQUIRED' && !autorizacao ? null : errorMessage(e, 'Não foi possível concluir.')); setFazendo(false) }
  }
  return { pedindo, erro, fazendo, fazer, desistir: () => setPedindo(false) }
}
function Rodape({ fazendo, disabled, label, onCancel, onConfirm }: { fazendo: boolean; disabled: boolean; label: string; onCancel: () => void; onConfirm: () => void }) {
  return <div className="erp-dialog-actions"><Button variant="outline" disabled={fazendo} onClick={onCancel}>Voltar</Button><Button disabled={fazendo || disabled} onClick={onConfirm}>{fazendo ? <Loader2 className="size-4 animate-spin" /> : null}{label}</Button></div>
}

function Cancelar({ data: { venda, estornos }, metade, supervisor, turnos, onCancel, onDone }: Etapa & { metade: boolean }) {
  const [motivo, setMotivo] = useState(metade ? 'Continuar o cancelamento já pedido' : ''), [turno, setTurno] = useState(turnos?.length === 1 ? turnos[0].id : '')
  const externo = venda.formas.filter(f => !['dinheiro', 'crediario'].includes(f.tipo)), pronto = motivo.trim().length >= 15 && (!turnos || Boolean(turno))
  const { pedindo, erro, fazendo, fazer } = useAutorizada(async autorizacao_id => (await erpJson<{ mensagem: string }>(`/api/erp/pdv/vendas/${venda.id}/cancelar`, { method: 'POST', body: { motivo: motivo.trim(), ...(autorizacao_id ? { autorizacao_id } : {}), ...(turno ? { turno_id: Number(turno) } : {}) } })).mensagem, onDone)
  const pedido: PedirAutorizacao = { tipo: 'cancelamento', venda_id: Number(venda.id), motivo: motivo.trim() }
  return <section aria-label="Cancelar a venda" className="grid gap-3 rounded-md border p-4"><h3 className="font-medium">{metade ? 'Continuar o cancelamento' : 'Cancelar a venda inteira'}</h3>
    <p className="text-gray-600">A nota é cancelada, os produtos voltam ao estoque e o dinheiro volta ao cliente.{externo.length && !estornos.length ? ` ${externo.map(f => `${currency(f.valor)} em ${nomeForma(f.tipo)}`).join(' e ')} você devolve na maquininha ou no banco.` : ''}</p>
    {!metade ? <Field label="Motivo (mínimo 15 caracteres; vai para a SEFAZ)"><input autoFocus className={inputClass} maxLength={255} disabled={pedindo} value={motivo} onChange={e => setMotivo(e.target.value)} /></Field> : null}
    <EscolherTurno turnos={turnos} valor={turno} onChange={setTurno} />
    {pedindo && !supervisor ? <EsperaAutorizacao pedido={pedido} texto="O supervisor precisa autorizar este cancelamento." onAutorizado={id => void fazer(id)} /> : null}<DialogError error={erro} />
    <Rodape fazendo={fazendo} disabled={!pronto || pedindo} label={metade ? 'Continuar' : 'Cancelar a venda'} onCancel={onCancel} onConfirm={() => void fazer()} /></section>
}

function Devolver({ data: { venda, itens, cliente_identificado }, supervisor, turnos, onCancel, onDone }: Etapa) {
  const [qtds, setQtds] = useState<Record<string, string>>({}), [forma, setForma] = useState<DevolverVenda['forma'] | ''>(''), [motivo, setMotivo] = useState(''), [turno, setTurno] = useState(turnos?.length === 1 ? turnos[0].id : ''), mutation = useCommercialMutation()
  const escolhidos = itens.map(i => ({ item: i, quantidade: toNumber(qtds[i.id] ?? '') ?? 0 })).filter(x => x.quantidade > 0), demais = escolhidos.some(x => !(x.quantidade <= x.item.quantidade - x.item.devolvido + 1e-9))
  const corpo = { motivo: motivo.trim(), forma: forma as DevolverVenda['forma'], itens: escolhidos.map(x => ({ venda_item_id: Number(x.item.id), quantidade: x.quantidade })) }
  const formas = (['dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'credito', 'abater'] as const).filter(f => f === 'credito' ? cliente_identificado : f === 'abater' ? venda.formas.some(x => x.tipo === 'crediario') : true)
  const { pedindo, erro, fazendo, fazer } = useAutorizada(async autorizacao_id => {
    const r = await erpJson<{ numero: string; valor: number; nota_de_devolucao: boolean }>(`/api/erp/pdv/vendas/${venda.id}/devolver`, { method: 'POST', idempotent: true, mutation, body: { ...corpo, ...(autorizacao_id ? { autorizacao_id } : {}), ...(turno ? { turno_id: Number(turno) } : {}) } })
    return `Devolução ${r.numero} registrada: ${currency(r.valor)} em ${nomeForma(corpo.forma).toLowerCase()}.${r.nota_de_devolucao ? ' Falta a NF-e de devolução: emita em Vendas, na venda, em Ver devoluções.' : ''}`
  }, onDone)
  return <section aria-label="Devolver itens" className="grid gap-3 rounded-md border p-4"><h3 className="font-medium">Devolver itens</h3>
    {itens.filter(i => i.quantidade > i.devolvido).map(i => <label key={i.id} className="flex items-center gap-3"><span className="flex-1">{i.descricao} <span className="text-gray-500">(até {quantidade(i.quantidade - i.devolvido)})</span></span><input aria-label={`Quantidade a devolver de ${i.descricao}`} disabled={pedindo} className={`${inputClass} w-24`} inputMode="decimal" placeholder="0" value={qtds[i.id] ?? ''} onChange={e => setQtds({ ...qtds, [i.id]: e.target.value })} /></label>)}
    {demais ? <p className="text-xs text-red-600">A quantidade passa do que foi vendido.</p> : null}
    <div className="grid gap-1.5"><span className="text-xs font-medium text-gray-600">Como devolver o valor</span><NativeSelect label="Como devolver o valor" disabled={pedindo} value={forma} placeholder="Selecione" options={formas.map(f => ({ id: f, nome: nomeForma(f) }))} onChange={f => setForma(f as DevolverVenda['forma'])} /></div>
    <Field label="Motivo"><input className={inputClass} disabled={pedindo} maxLength={500} value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ex.: produto com defeito" /></Field><EscolherTurno turnos={turnos} valor={turno} onChange={setTurno} />
    {pedindo && !supervisor ? <EsperaAutorizacao pedido={{ tipo: 'devolucao', venda_id: Number(venda.id), ...corpo }} texto="O supervisor precisa autorizar esta devolução." onAutorizado={id => void fazer(id)} /> : null}<DialogError error={erro} />
    <Rodape fazendo={fazendo} disabled={!escolhidos.length || demais || !forma || motivo.trim().length < 3 || (turnos !== null && !turno) || pedindo} label="Registrar devolução" onCancel={onCancel} onConfirm={() => void fazer()} /></section>
}
