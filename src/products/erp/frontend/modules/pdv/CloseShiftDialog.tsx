'use client'

import { useState } from 'react'
import { Loader2, Printer } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import type { TipoPagamentoPdv } from '@/products/erp/regras/pdv'
import type { TurnoPdv } from '@/products/erp/shared/pdv'
import { useLista } from '../ecommerce/comum'
import { DialogActions, DialogError, Field, currency, erpJson, errorMessage, inputClass } from '../vendas/commercialUi'
import { AvisoValor, codigoDoErro, detalhesDoErro, lerValor, nomeForma } from './comum'
import { imprimirFechamento } from './recibo'

export type Conferencia = { id: string; tipo: TipoPagamentoPdv; esperado: number; informado: number; diferenca: number; justificativa: string | null; pagamento_ajuste_id: string | null }
export type TurnoDetalhado = { turno: TurnoPdv; movimentos: { id: string; tipo: string; valor: number; motivo: string; criado_em: string }[]; conferencia: Conferencia[]; formas: TipoPagamentoPdv[]; esperado: { tipo: TipoPagamentoPdv; esperado: number }[] | null; pendencias: { desfazendo: number; notas: number; estornos: number } }

/** Fechamento às cegas: a pessoa informa o que contou e só depois vê o esperado e a diferença. */
export function CloseShiftDialog({ turno, titulo, aberta, onClose, onDone }: { turno: string; titulo: string; aberta?: boolean; onClose: () => void; onDone: () => void }) {
  const { data, error } = useLista<TurnoDetalhado>(`/api/erp/pdv/turnos/${turno}`)
  const [valores, setValores] = useState<Record<string, string>>({}), [motivos, setMotivos] = useState<Record<string, string>>({}), [diferencas, setDiferencas] = useState<Record<string, number>>({}), [observacao, setObservacao] = useState('')
  const [erro, setErro] = useState<string | null>(null), [salvando, setSalvando] = useState(false), [fechado, setFechado] = useState<TurnoDetalhado | null>(null)
  const formas = data?.formas ?? [], pronto = formas.length > 0 && formas.every(f => lerValor(valores[f] ?? '') !== null && (diferencas[f] === undefined || motivos[f]?.trim()))
  async function fechar() {
    setSalvando(true); setErro(null)
    try {
      setFechado(await erpJson<TurnoDetalhado>(`/api/erp/pdv/turnos/${turno}/fechar`, { method: 'POST', body: { informados: formas.map(tipo => ({ tipo, valor: lerValor(valores[tipo]), ...(motivos[tipo]?.trim() ? { justificativa: motivos[tipo].trim() } : {}) })), ...(observacao.trim() ? { observacao: observacao.trim() } : {}) } }))
    } catch (e) {
      if (codigoDoErro(e) === 'JUSTIFICATION_REQUIRED') setDiferencas(Object.fromEntries((detalhesDoErro<{ diferencas: { tipo: string; diferenca: number }[] }>(e).diferencas ?? []).map(d => [d.tipo, d.diferenca])))
      setErro(errorMessage(e, 'Não foi possível fechar o caixa.'))
    } finally { setSalvando(false) }
  }
  if (fechado) return <Dialog open onOpenChange={v => { if (!v) onDone() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>{titulo} fechado</DialogTitle></DialogHeader>
    <p className="text-sm text-gray-600">{fechado.turno.vendas} venda(s), {currency(fechado.turno.total)} no total.</p><TabelaConferencia linhas={fechado.conferencia} /><div className="erp-dialog-actions pt-2"><Button variant="outline" onClick={() => imprimirFechamento(fechado)}><Printer className="size-4" />Imprimir resumo</Button><Button autoFocus onClick={onDone}>Concluir</Button></div></DialogContent></Dialog>
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto"><DialogHeader><DialogTitle>Fechar {titulo}</DialogTitle></DialogHeader>
    {!data ? error ? <DialogError error={error} /> : <Loader2 className="mx-auto my-6 size-5 animate-spin" /> : <div className="grid gap-4 py-1">
      <p className="text-sm text-gray-600">Conte o dinheiro da gaveta e some os comprovantes da maquininha. O valor esperado aparece depois.</p>
      {aberta ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Há uma venda aberta ou em espera nesta tela. Ela será apagada.</p> : null}
      {data.pendencias.notas || data.pendencias.estornos ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Ficam para resolver: {[data.pendencias.notas && `${data.pendencias.notas} nota(s) não emitida(s)`, data.pendencias.estornos && `${data.pendencias.estornos} estorno(s) a confirmar`].filter(Boolean).join(' e ')}.</p> : null}
      {formas.map((f, i) => <div key={f} className="grid gap-2"><Field label={`${f === 'dinheiro' ? 'Dinheiro na gaveta' : f === 'crediario' ? 'Vendido no crediário' : `Total em ${nomeForma(f)}`} (R$)`}><input autoFocus={i === 0} className={`${inputClass} h-11`} inputMode="decimal" placeholder="0,00" value={valores[f] ?? ''} onChange={e => { setValores({ ...valores, [f]: e.target.value }); setDiferencas(d => { const n = { ...d }; delete n[f]; return n }) }} /></Field><AvisoValor texto={valores[f] ?? ''} />
        {diferencas[f] !== undefined ? <Field label={`${diferencas[f] < 0 ? 'Faltam' : 'Sobram'} ${currency(Math.abs(diferencas[f]))}. Conte de novo ou explique`}><input className={inputClass} maxLength={500} value={motivos[f] ?? ''} onChange={e => setMotivos({ ...motivos, [f]: e.target.value })} /></Field> : null}</div>)}
      <Field label="Observação (opcional)"><input className={inputClass} maxLength={1000} value={observacao} onChange={e => setObservacao(e.target.value)} /></Field><DialogError error={erro} /></div>}
    <DialogActions onCancel={onClose} onConfirm={() => void fechar()} saving={salvando} label="Fechar o caixa" disabled={!pronto} />
  </DialogContent></Dialog>
}

export function TabelaConferencia({ linhas }: { linhas: Conferencia[] }) {
  return <table className="w-full text-sm"><thead><tr className="border-b text-left text-xs text-gray-500"><th className="py-2 font-medium">Forma</th><th className="text-right font-medium">Esperado</th><th className="text-right font-medium">Contado</th><th className="text-right font-medium">Diferença</th></tr></thead>
    <tbody>{linhas.map(l => <tr key={l.id} className="border-b"><td className="py-2">{nomeForma(l.tipo)}{l.justificativa ? <span className="block text-xs text-gray-500">{l.justificativa}</span> : null}</td><td className="text-right tabular-nums">{currency(l.esperado)}</td><td className="text-right tabular-nums">{currency(l.informado)}</td><td className={`text-right font-medium tabular-nums ${l.diferenca ? 'text-red-700' : ''}`}>{currency(l.diferenca)}</td></tr>)}</tbody></table>
}
