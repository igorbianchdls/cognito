'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import { DialogError, Field, erpJson, errorMessage, inputClass } from '../../vendas/commercialUi'
import { AvisoValor, codigoDoErro, lerValor } from '../comum'

export function OpenShift({ sessao, onOpened }: { sessao: SessaoPdv; onOpened: () => void }) {
  const livres = sessao.caixas.filter(c => c.ativo && !c.turno_id), ocupados = sessao.caixas.filter(c => c.ativo && c.turno_id)
  const [caixa, setCaixa] = useState(livres.length === 1 ? livres[0].id : ''), [valor, setValor] = useState(''), [motivo, setMotivo] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null), [enviando, setEnviando] = useState(false), contado = lerValor(valor)
  async function abrir(e: React.FormEvent) {
    e.preventDefault()
    if (!caixa || contado === null || enviando) return
    setEnviando(true); setErro(null)
    try { await erpJson('/api/erp/pdv/turnos', { method: 'POST', body: { caixa_id: Number(caixa), valor_abertura: contado, ...(motivo?.trim() ? { justificativa: motivo.trim() } : {}) } }); onOpened() }
    catch (e) {
      if (codigoDoErro(e) === 'JUSTIFICATION_REQUIRED') { setMotivo(m => m ?? ''); setErro('O valor é diferente do contado no último fechamento deste caixa. Se você colocou troco agora, abra com o valor que já estava na gaveta (0 no primeiro uso) e registre o troco em Sangria e suprimento (F8). Senão, conte de novo ou explique o motivo.') }
      else setErro(errorMessage(e, 'Não foi possível abrir o caixa.'))
      setEnviando(false)
    }
  }
  // Valor ou caixa corrigido: a diferença anterior não vale mais, e o servidor confere de novo.
  const recontar = () => { setMotivo(null); setErro(null) }
  return <form onSubmit={abrir} className="grid w-full max-w-md gap-5 rounded-lg border border-[#e3e3de] bg-white p-7">
    <div><h1 className="text-xl font-semibold">Abrir o caixa</h1><p className="mt-1 text-sm text-gray-600">{sessao.pessoa}</p></div>
    {livres.length ? <>
      <fieldset className="grid gap-2"><legend className="mb-1.5 text-xs font-medium text-gray-600">Caixa</legend>
        {livres.map(c => <label key={c.id} className={`flex cursor-pointer items-center gap-3 rounded-md border px-4 py-3 text-[15px] ${caixa === c.id ? 'border-[#111] bg-[#fafaf8] font-medium' : 'border-[#dfdfdc]'}`}>
          <input type="radio" name="caixa" checked={caixa === c.id} onChange={() => { setCaixa(c.id); recontar() }} />{c.nome}</label>)}
      </fieldset>
      <Field label="Dinheiro na gaveta agora (R$)"><input className={`${inputClass} h-12 text-lg`} inputMode="decimal" autoFocus placeholder="0,00" value={valor} onChange={e => { setValor(e.target.value); recontar() }} /></Field><AvisoValor texto={valor} />
      {motivo !== null ? <Field label="Motivo da diferença"><input className={inputClass} value={motivo} maxLength={500} onChange={e => setMotivo(e.target.value)} /></Field> : null}
      <DialogError error={erro} />
      <Button type="submit" className="h-12 text-base" disabled={!caixa || contado === null || enviando || (motivo !== null && !motivo.trim())}>{enviando ? <Loader2 className="size-4 animate-spin" /> : null}Abrir o caixa</Button>
    </> : <p className="text-sm text-gray-600">{sessao.caixas.some(c => c.ativo) ? 'Todos os caixas estão em uso.' : sessao.supervisor ? 'Cadastre o primeiro caixa em Frente de caixa › Caixas.' : 'Nenhum caixa cadastrado. Peça a quem administra a empresa.'}</p>}
    {ocupados.length ? <p className="text-xs text-gray-500">Em uso: {ocupados.map(c => `${c.nome} (${c.operador ?? 'outra pessoa'})`).join(', ')}.</p> : null}
    <Link href={sessao.supervisor ? '/erp/pdv/turnos' : '/configuracoes'} className="text-sm text-[#245ea6] hover:underline">{sessao.supervisor ? 'Ir para a gestão da frente de caixa' : 'Minha conta'}</Link>
  </form>
}
