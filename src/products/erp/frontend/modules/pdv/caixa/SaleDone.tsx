'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2, Printer } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { ErpStatusBadge } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import type { NotaPdv, VendaDoPdv } from '@/products/erp/shared/pdv'
import { DialogError, currency, erpJson, errorMessage } from '../../vendas/commercialUi'
import { NOTA, imprimir } from '../comum'
import { imprimirComprovante } from '../recibo'
import { Tecla } from './SaleScreen'

/** Venda concluída: o troco aparece na hora e a nota é pedida em seguida. */
export function SaleDone({ venda, sessao, onNova }: { venda: VendaDoPdv; sessao: SessaoPdv; onNova: () => void }) {
  const [nota, setNota] = useState<NotaPdv>(venda.nota), [emitindo, setEmitindo] = useState(false), [erro, setErro] = useState<string | null>(null), comecou = useRef(false)
  const emitir = useCallback(async () => {
    setEmitindo(true); setErro(null)
    try { setNota(await erpJson<NotaPdv>(`/api/erp/pdv/vendas/${venda.id}/nota`, { method: 'POST' })) }
    catch (e) { setErro(errorMessage(e, 'Não foi possível emitir a nota agora. A venda está registrada.')) } finally { setEmitindo(false) }
  }, [venda.id])
  const sempre = sessao.caixa!.configuracao.emitir_nota === 'sempre'
  useEffect(() => { if (sempre && !comecou.current && venda.nota.situacao === 'sem_nota') { comecou.current = true; void emitir() } }, [sempre, venda.nota.situacao, emitir])
  const pronta = ['emitida', 'contingencia'].includes(nota.situacao)
  return <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-5"><section className="grid w-full max-w-lg gap-5 rounded-lg border border-[#e3e3de] bg-white p-8 text-center">
    <div><CheckCircle2 className="mx-auto size-11 text-emerald-600" /><h1 className="mt-3 text-xl font-semibold">Venda {venda.numero} concluída</h1><p className="mt-1 text-gray-600">{currency(venda.total)}</p></div>
    {venda.troco > 0 ? <p className="rounded-md bg-[#f4f4f1] py-4 text-lg">Troco <strong className="block text-5xl tabular-nums">{currency(venda.troco)}</strong></p> : null}
    <div className="grid justify-items-center gap-2 text-sm" aria-live="polite">{emitindo ? <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Emitindo a nota…</p> : <p className="flex items-center gap-2">Nota fiscal: <ErpStatusBadge status={nota.situacao} label={NOTA[nota.situacao].nome} tone={NOTA[nota.situacao].tom} /></p>}
      {!emitindo && nota.mensagem ? <p className="text-amber-800">{nota.mensagem}</p> : null}{!emitindo && !pronta && (nota.situacao !== 'sem_nota' || erro) ? <p className="text-gray-500">A venda está registrada. Você pode atender o próximo cliente e resolver a nota depois, em Últimas vendas.</p> : null}</div>
    <DialogError error={erro} />
    <div className="flex flex-wrap justify-center gap-2">
      {nota.tem_cupom ? <Button variant="outline" onClick={() => imprimir({ url: `/api/erp/pdv/vendas/${venda.id}/cupom` })}><Printer className="size-4" />Imprimir cupom</Button> : null}
      {!pronta && !emitindo ? <><Button variant="outline" onClick={() => void emitir()}>{nota.situacao === 'sem_nota' ? 'Emitir a nota' : 'Tentar a nota de novo'}</Button><Button variant="outline" onClick={() => void imprimirComprovante(venda.id).catch(e => setErro(errorMessage(e, 'Não foi possível imprimir.')))}><Printer className="size-4" />Comprovante sem valor fiscal</Button></> : null}
    </div>
    <Button autoFocus className="h-14 bg-[#c9f20a] text-lg font-semibold text-[#142000] hover:bg-[#b9df09]" onClick={onNova}>Nova venda <Tecla t="F2" /></Button>
  </section></div>
}
