'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { NOME_PAGAMENTO_PDV, type TipoPagamentoPdv } from '@/products/erp/regras/pdv'
import { AVISO_NUMERO_DIGITADO, lerNumeroDigitado } from '@/products/erp/shared/numeroDigitado'
import type { EventoPdv, NotaPdv, PedirAutorizacao } from '@/products/erp/shared/pdv'
import { ErpRequestError } from '../../services/erpProfessionalClient'
import { DialogError, currency, erpJson, errorMessage } from '../vendas/commercialUi'

/** "1.234,56", "1234,56" ou "1234.56" em reais; null quando não é um valor (o formato americano também não é). */
export function lerValor(texto: string): number | null {
  const limpo = texto.trim().replace(/^R\$\s*/, ''), normal = lerNumeroDigitado(limpo) ?? ''
  return /^\d+(\.\d+)?$/.test(normal) ? Math.round(Number(normal) * 100) / 100 : null
}
/** Aviso embaixo do campo quando o que foi digitado não é um valor. */
export const AvisoValor = ({ texto }: { texto: string }) => texto.trim() && lerValor(texto) === null ? <p role="alert" className="text-sm text-red-700">{AVISO_NUMERO_DIGITADO}</p> : null
export const textoValor = (valor: number) => valor.toFixed(2).replace('.', ',')
export const codigoDoErro = (error: unknown) => error instanceof ErpRequestError ? error.code : ''
export const detalhesDoErro = <T,>(error: unknown) => (error instanceof ErpRequestError ? error.details ?? {} : {}) as Partial<T>
/** Sem resposta do servidor: a operação pode ter sido feita. */
export const semResposta = (error: unknown) => !(error instanceof ErpRequestError) || error.recovery === 'verify'
export const nomeForma = (tipo: string) => tipo === 'credito' ? 'Crédito para o cliente' : tipo === 'abater' ? 'Abater do crediário' : NOME_PAGAMENTO_PDV[tipo as TipoPagamentoPdv] ?? tipo
export const quantidade = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 })

export const NOTA: Record<NotaPdv['situacao'], { nome: string; tom: 'default' | 'success' | 'warning' | 'danger' }> = {
  emitida: { nome: 'Emitida', tom: 'success' }, contingencia: { nome: 'Emitida sem internet', tom: 'warning' }, aguardando: { nome: 'Aguardando a SEFAZ', tom: 'warning' },
  falha: { nome: 'Não emitida', tom: 'danger' }, cancelada: { nome: 'Cancelada', tom: 'default' }, sem_nota: { nome: 'Sem nota', tom: 'warning' },
}

export const EVENTOS: Record<string, string> = {
  desconto: 'Desconto acima do limite', cancelamento: 'Cancelamento de venda', devolucao: 'Devolução', sangria: 'Sangria', suprimento: 'Suprimento', abertura_com_diferenca: 'Abertura com diferença',
  fechamento_com_diferenca: 'Fechamento com diferença', ajuste_de_diferenca: 'Diferença lançada no financeiro', item_removido: 'Item retirado da venda', carrinho_descartado: 'Venda descartada', reimpressao: 'Cupom reimpresso',
}
/** O que aconteceu, numa frase. */
export function resumoDoEvento(e: EventoPdv) {
  const d = e.dados as { bruto?: number; desconto?: number; percentual?: number; total?: number; motivo?: string; forma?: string; valor?: number; itens?: number | { quantidade: number; descricao: string }[]; esperado?: number; informado?: number
    justificativa?: string | null; diferencas?: { tipo: string; esperado: number; informado: number; justificativa?: string }[]; diferenca?: number; produto?: string; quantidade?: number }
  const partes: (string | false | null | undefined)[] = [
    d.desconto !== undefined && `${currency(d.desconto)} em ${currency(d.bruto)} (${String(d.percentual).replace('.', ',')}%)`,
    d.produto && `${quantidade(d.quantidade ?? 1)} × ${d.produto}`, Array.isArray(d.itens) && d.itens.map(i => `${quantidade(i.quantidade)} × ${i.descricao}`).join(', '),
    typeof d.itens === 'number' && `${d.itens} item(ns)`, d.total !== undefined && currency(d.total), d.valor !== undefined && currency(d.valor), d.forma && nomeForma(d.forma),
    d.esperado !== undefined && `esperado ${currency(d.esperado)}, contado ${currency(d.informado)}`,
    d.diferencas?.map(x => `${nomeForma(x.tipo)}: esperado ${currency(x.esperado)}, contado ${currency(x.informado)}${x.justificativa ? ` (${x.justificativa})` : ''}`).join('; '),
    d.diferenca !== undefined && currency(d.diferenca), d.motivo ?? d.justificativa]
  return partes.filter(Boolean).join(' · ')
}

/** Pede a autorização e espera a resposta do supervisor, que decide na tela dele (ERP › Frente de caixa › Autorizações). */
export function EsperaAutorizacao({ pedido, texto, onAutorizado }: { pedido: PedirAutorizacao; texto: string; onAutorizado: (id: number) => void }) {
  const [id, setId] = useState<string | null>(null), [erro, setErro] = useState<string | null>(null), [enviando, setEnviando] = useState(false)
  const avisar = useRef(onAutorizado)
  useEffect(() => { avisar.current = onAutorizado })
  useEffect(() => {
    if (!id) return
    const timer = setInterval(() => {
      erpJson<EventoPdv>(`/api/erp/pdv/autorizacoes/${id}`).then(e => {
        if (e.situacao === 'aguardando') return
        clearInterval(timer)
        if (e.situacao === 'autorizado') { avisar.current(Number(id)); return }
        setId(null); setErro(e.situacao === 'recusado' ? `${e.decidido_por ?? 'O supervisor'} recusou o pedido.` : 'O pedido venceu sem resposta. Peça de novo.')
      }).catch(() => undefined)
    }, 2500)
    return () => clearInterval(timer)
  }, [id])
  async function pedir() {
    setEnviando(true); setErro(null)
    try { setId((await erpJson<{ id: string }>('/api/erp/pdv/autorizacoes', { method: 'POST', body: pedido })).id) }
    catch (e) { setErro(errorMessage(e, 'Não foi possível pedir a autorização.')) } finally { setEnviando(false) }
  }
  return <div className="grid gap-3 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
    <p>{texto}</p>
    {id ? <p role="status" className="flex items-center gap-2 font-medium"><Loader2 className="size-4 animate-spin" />Aguardando o supervisor responder em Frente de caixa › Autorizações…</p>
      : <Button className="w-fit" disabled={enviando} onClick={() => void pedir()}>{enviando ? <Loader2 className="size-4 animate-spin" /> : null}Pedir autorização</Button>}
    <DialogError error={erro} />
  </div>
}

/** Imprime um arquivo ou um texto sem sair da tela. */
export function imprimir(origem: { url: string } | { html: string }) {
  const quadro = document.createElement('iframe')
  quadro.style.cssText = 'position:fixed;width:1px;height:1px;right:0;bottom:0;border:0;opacity:0'
  quadro.title = 'Impressão'
  quadro.onload = () => { try { quadro.contentWindow?.focus(); quadro.contentWindow?.print() } catch { if ('url' in origem) window.open(origem.url, '_blank') } }
  if ('url' in origem) quadro.src = origem.url; else quadro.srcdoc = origem.html
  document.body.appendChild(quadro)
  setTimeout(() => quadro.remove(), 5 * 60_000)
}
