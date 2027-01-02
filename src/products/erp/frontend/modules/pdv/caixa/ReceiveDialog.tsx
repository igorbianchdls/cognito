'use client'

import { useState } from 'react'
import { Loader2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { validarDescontoPdv, type TipoPagamentoPdv } from '@/products/erp/regras/pdv'
import type { SessaoPdv } from '@/products/erp/server/pdv/sessao'
import { sumMoney } from '@/products/erp/shared/erpMoney'
import type { VendaDoPdv, VendaPdvEnvio } from '@/products/erp/shared/pdv'
import { DialogError, Field, NativeSelect, currency, erpJson, errorMessage, inputClass } from '../../vendas/commercialUi'
import { AvisoValor, EsperaAutorizacao, codigoDoErro, detalhesDoErro, lerValor, nomeForma, semResposta, textoValor } from '../comum'
import { totais, type Carrinho } from './carrinho'

type Pagamento = VendaPdvEnvio['pagamentos'][number]
const BANDEIRAS = [['01', 'Visa'], ['02', 'Mastercard'], ['06', 'Elo'], ['03', 'American Express'], ['05', 'Diners'], ['07', 'Hipercard'], ['99', 'Outra']].map(([id, nome]) => ({ id, nome }))
const cartao = (t: string) => t === 'cartao_credito' || t === 'cartao_debito'

export function ReceiveDialog({ sessao, carrinho, documento, onClose, onPrecos, onDone }: {
  sessao: SessaoPdv; carrinho: Carrinho; documento: string; onClose: () => void; onPrecos: (itens: { produto_id: number; preco: number }[], mensagem: string) => void; onDone: (venda: VendaDoPdv) => void
}) {
  const conta = totais(carrinho), formas = sessao.caixa!.configuracao.formas.map(f => f.tipo)
  const [pagos, setPagos] = useState<Pagamento[]>([]), falta = sumMoney([conta.total, ...pagos.map(p => -p.valor)])
  const [tipo, setTipo] = useState<TipoPagamentoPdv>(formas[0]), [texto, setTexto] = useState(''), [parcelas, setParcelas] = useState('1'), [vencimento, setVencimento] = useState(''), [bandeira, setBandeira] = useState(''), [autorizacao, setAutorizacao] = useState('')
  const [erro, setErro] = useState<string | null>(null), [enviando, setEnviando] = useState(false), [incerta, setIncerta] = useState<Pagamento[] | null>(null)
  const passou = !sessao.supervisor && !validarDescontoPdv({ percentual: conta.percentual, limite: sessao.limite_desconto, autorizado: false }).ok
  const [pedir, setPedir] = useState(passou), [autorizado, setAutorizado] = useState<number | undefined>()
  const digitado = texto.trim() ? lerValor(texto) : falta, valor = digitado === null ? null : Math.min(digitado, falta), troco = tipo === 'dinheiro' && digitado !== null ? Math.max(0, sumMoney([digitado, -falta])) : 0
  const escolher = (t: TipoPagamentoPdv) => { setTipo(t); setTexto(''); setParcelas('1'); setErro(null) }

  /** Junta o que está na tela aos pagamentos já lançados; null quando algo não fecha. */
  function lancar(): Pagamento[] | null {
    if (falta <= 0) return pagos
    if (digitado === null || digitado <= 0 || valor === null) { setErro('Informe o valor recebido.'); return null }
    if (tipo !== 'dinheiro' && digitado > falta) { setErro(`Só o dinheiro tem troco. Em ${nomeForma(tipo)}, cobre no máximo ${currency(falta)}.`); return null }
    if (tipo === 'dinheiro' && pagos.some(p => p.tipo === 'dinheiro')) { setErro('O dinheiro já foi lançado. Retire o lançamento para mudar o valor.'); return null }
    if (tipo === 'crediario' && !carrinho.cliente) { setErro('Escolha o cliente (F3) para vender no crediário.'); return null }
    return [...pagos, { tipo, valor, ...(tipo === 'dinheiro' ? { recebido: digitado } : {}), ...(tipo === 'cartao_credito' || tipo === 'crediario' ? { parcelas: Number(parcelas) || 1 } : {}),
      ...(tipo === 'crediario' && vencimento ? { primeiro_vencimento: vencimento } : {}), ...(cartao(tipo) && bandeira ? { bandeira } : {}), ...((cartao(tipo) || tipo === 'pix') && autorizacao.trim() ? { autorizacao: autorizacao.trim() } : {}) }]
  }
  async function concluir(pagamentos: Pagamento[]) {
    setEnviando(true); setErro(null)
    const envio: VendaPdvEnvio = { chave: carrinho.chave, cliente_id: carrinho.cliente ? Number(carrinho.cliente.id) : null, vendedor_id: carrinho.vendedor_id ? Number(carrinho.vendedor_id) : null, documento_nota: documento || null, desconto: carrinho.desconto,
      itens: carrinho.itens.map(i => ({ produto_id: Number(i.produto_id), quantidade: i.quantidade, preco: i.preco, desconto: i.desconto })), pagamentos, ...(autorizado ? { autorizacao_id: autorizado } : {}) }
    try { onDone((await erpJson<{ venda: VendaDoPdv }>('/api/erp/pdv/vendas', { method: 'POST', body: envio })).venda); return }
    catch (e) {
      const codigo = codigoDoErro(e), mensagem = errorMessage(e, 'Não foi possível concluir a venda.')
      if (codigo === 'PRICE_CHANGED') { onPrecos(detalhesDoErro<{ itens: { produto_id: number; preco: number }[] }>(e).itens ?? [], mensagem); return }
      if (codigo === 'AUTHORIZATION_REQUIRED') { setAutorizado(undefined); setPedir(true) }
      if (semResposta(e)) { setIncerta(pagamentos); setErro('Não chegou resposta do servidor. Toque em Tentar de novo: a mesma venda não é registrada duas vezes.') } else { setIncerta(null); setErro(mensagem) }
    }
    setEnviando(false)
  }
  function enviar(e: React.FormEvent) {
    e.preventDefault()
    if (enviando) return
    if (incerta) { void concluir(incerta); return }
    const todos = lancar()
    if (!todos) return
    setPagos(todos); setTexto(''); setAutorizacao(''); setBandeira(''); setErro(null)
    if (sumMoney([conta.total, ...todos.map(p => -p.valor)]) <= 0) void concluir(todos)
  }
  const completa = falta <= 0 || (digitado !== null && digitado >= falta)
  return <Dialog open onOpenChange={v => { if (!v && !enviando) onClose() }}><DialogContent className="max-h-[94vh] max-w-xl overflow-y-auto"><DialogHeader><DialogTitle>Receber {currency(conta.total)}</DialogTitle></DialogHeader>
    {pedir ? <div className="grid gap-3"><EsperaAutorizacao pedido={{ tipo: 'desconto', chave: carrinho.chave, bruto: conta.bruto, desconto: conta.desconto }} onAutorizado={id => { setAutorizado(id); setPedir(false); setErro(null) }}
      texto={`O desconto de ${conta.percentual.toFixed(2).replace('.', ',')}% passa do seu limite. O supervisor precisa autorizar.`} /><Button variant="outline" className="w-fit" onClick={onClose}>Voltar à venda</Button></div>
    : <form onSubmit={enviar} className="grid gap-4">
      {pagos.length ? <ul aria-label="Pagamentos lançados" className="divide-y rounded-md border text-sm">{pagos.map((p, i) => <li key={i} className="flex items-center gap-3 px-3 py-2"><span className="flex-1">{nomeForma(p.tipo)}{(p.parcelas ?? 1) > 1 ? ` em ${p.parcelas}x` : ''}</span><strong className="tabular-nums">{currency(p.valor)}</strong>
        <button type="button" disabled={enviando || Boolean(incerta)} aria-label={`Retirar ${nomeForma(p.tipo)}`} onClick={() => setPagos(pagos.filter(x => x !== p))}><X className="size-4" /></button></li>)}</ul> : null}
      {!incerta && falta > 0 ? <fieldset disabled={enviando} className="grid gap-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Forma de pagamento">{formas.map(f => <button key={f} type="button" role="radio" aria-checked={tipo === f} onClick={() => escolher(f)} className={`h-12 rounded-md border px-2 text-sm ${tipo === f ? 'border-[#111] bg-[#111] font-medium text-white' : 'border-[#dfdfdc] hover:bg-[#fafaf8]'}`}>{nomeForma(f)}</button>)}</div>
        <Field label={tipo === 'dinheiro' ? 'Quanto o cliente entregou (R$)' : `Valor em ${nomeForma(tipo)} (R$)`}><input key={tipo} autoFocus className={`${inputClass} h-14 text-2xl tabular-nums`} inputMode="decimal" placeholder={textoValor(falta)} value={texto} onChange={e => { setTexto(e.target.value); setErro(null) }} /></Field><AvisoValor texto={texto} />
        {tipo === 'cartao_credito' || tipo === 'crediario' ? <div className="grid gap-3 sm:grid-cols-2"><Field label="Parcelas"><select className={inputClass} value={parcelas} onChange={e => setParcelas(e.target.value)}>{Array.from({ length: 24 }, (_, i) => <option key={i} value={i + 1}>{i + 1}x{valor ? ` de ${currency(valor / (i + 1))}` : ''}</option>)}</select></Field>
          {tipo === 'crediario' ? <Field label="Primeiro vencimento (padrão: 1 mês)"><input type="date" className={inputClass} value={vencimento} onChange={e => setVencimento(e.target.value)} /></Field> : null}</div> : null}
        {cartao(tipo) || tipo === 'pix' ? <><p className="rounded-md bg-[#f4f4f1] px-3 py-2 text-sm">{cartao(tipo) ? 'Passe o cartão na maquininha' : 'Receba o Pix'} e só conclua depois de <strong>aprovado</strong>. O Otto não fala com a maquininha: ele registra o que você informar.</p>
          <div className="grid gap-3 sm:grid-cols-2">{cartao(tipo) ? <div className="grid gap-1.5"><span className="text-xs font-medium text-gray-600">Bandeira (opcional)</span><NativeSelect label="Bandeira" value={bandeira} placeholder="Não informar" options={BANDEIRAS} onChange={setBandeira} /></div> : null}
            <Field label="Código de autorização (opcional)"><input className={inputClass} maxLength={20} value={autorizacao} onChange={e => setAutorizacao(e.target.value)} /></Field></div></> : null}
      </fieldset> : null}
      <div className="flex items-baseline justify-between border-t pt-3 text-lg"><span>{troco > 0 ? 'Troco' : 'Falta receber'}</span><strong aria-label={troco > 0 ? 'Troco' : 'Falta'} className="text-3xl tabular-nums">{currency(troco > 0 ? troco : completa ? 0 : sumMoney([falta, -(valor ?? 0)]))}</strong></div>
      <DialogError error={erro} />
      <div className="erp-dialog-actions"><Button type="button" variant="outline" className="h-12" disabled={enviando} onClick={onClose}>Voltar</Button>
        <Button type="submit" className="h-12 min-w-44 text-base" disabled={enviando}>{enviando ? <Loader2 className="size-4 animate-spin" /> : null}{incerta ? 'Tentar de novo' : completa ? 'Concluir venda' : 'Lançar e continuar'}</Button></div>
    </form>}
  </DialogContent></Dialog>
}
