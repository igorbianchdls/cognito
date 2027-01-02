'use client'

import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import type { ClientePdv } from '@/products/erp/server/pdv/catalogo'
import { limparDocumento, validCnpj, validCpf } from '@/products/erp/shared/cpfCnpj'
import { discountAmount } from '@/products/erp/shared/erpMoney'
import { DialogActions, DialogError, Field, currency, erpJson, errorMessage, inputClass, useCommercialMutation } from '../../vendas/commercialUi'
import { dataHora } from '../../ecommerce/comum'
import { AvisoValor, lerValor, textoValor } from '../comum'
import { totais, type Carrinho } from './carrinho'

export function CustomerDialog({ cliente, documento, onClose, onSave }: { cliente: Carrinho['cliente']; documento: string; onClose: () => void; onSave: (cliente: Carrinho['cliente'], documento: string) => void }) {
  const [escolhido, setEscolhido] = useState(cliente), [doc, setDoc] = useState(documento), [busca, setBusca] = useState(''), [achados, setAchados] = useState<ClientePdv[] | null>(null)
  const [novo, setNovo] = useState<{ nome: string; documento: string; celular: string } | null>(null), [erro, setErro] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  const valido = (d: string) => { const limpo = limparDocumento(d); return !limpo || validCpf(limpo) || validCnpj(limpo) }
  useEffect(() => {
    if (busca.trim().length < 2) return
    let vivo = true
    const timer = setTimeout(() => { erpJson<{ registros: ClientePdv[] }>(`/api/erp/pdv/clientes?busca=${encodeURIComponent(busca)}`).then(r => { if (vivo) setAchados(r.registros) }).catch(e => { if (vivo) setErro(errorMessage(e, 'Não foi possível buscar.')) }) }, 250)
    return () => { vivo = false; clearTimeout(timer) }
  }, [busca])
  async function cadastrar() {
    if (!novo) return
    setSalvando(true); setErro(null)
    try {
      const c = await erpJson<ClientePdv>('/api/erp/pdv/clientes', { method: 'POST', body: { nome: novo.nome.trim(), ...(novo.documento.trim() ? { documento: novo.documento } : {}), ...(novo.celular.trim() ? { celular: novo.celular.trim() } : {}) } })
      setEscolhido({ id: c.id, nome: c.nome }); if (!doc && c.documento) setDoc(c.documento); setNovo(null); setBusca('')
    } catch (e) { setErro(errorMessage(e, 'Não foi possível cadastrar.')) } finally { setSalvando(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto"><DialogHeader><DialogTitle>Cliente e CPF na nota</DialogTitle></DialogHeader>
    <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (novo) void cadastrar(); else if (valido(doc)) onSave(escolhido, limparDocumento(doc)) }}>
      <Field label="CPF ou CNPJ na nota (opcional)"><input autoFocus className={inputClass} inputMode="numeric" value={doc} onChange={e => setDoc(e.target.value)} /></Field>
      {!valido(doc) ? <p className="-mt-3 text-xs text-red-600">CPF ou CNPJ inválido.</p> : null}
      {escolhido ? <p className="flex items-center justify-between rounded-md bg-[#f4f4f1] px-3 py-2 text-sm"><span>Cliente: <strong>{escolhido.nome}</strong></span><button type="button" className="text-[#245ea6] hover:underline" onClick={() => setEscolhido(null)}>Tirar</button></p> : null}
      {novo ? <fieldset className="grid gap-3 rounded-md border p-3"><legend className="px-1 text-xs font-medium text-gray-600">Novo cliente</legend>
        <Field label="Nome"><input className={inputClass} autoFocus maxLength={200} value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="CPF ou CNPJ"><input className={inputClass} inputMode="numeric" value={novo.documento} onChange={e => setNovo({ ...novo, documento: e.target.value })} /></Field>
          <Field label="Celular"><input className={inputClass} inputMode="tel" maxLength={30} value={novo.celular} onChange={e => setNovo({ ...novo, celular: e.target.value })} /></Field></div>
        <div className="erp-dialog-actions"><Button type="button" variant="outline" onClick={() => setNovo(null)}>Voltar</Button><Button type="submit" disabled={salvando || novo.nome.trim().length < 2 || !valido(novo.documento)}>Cadastrar</Button></div>
      </fieldset> : <>
        <Field label="Procurar cliente"><input className={inputClass} placeholder="Nome, documento ou celular" value={busca} onChange={e => { setBusca(e.target.value); setAchados(null) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (achados?.length === 1) { setEscolhido(achados[0]); setBusca('') } } }} /></Field>
        {busca.trim().length > 1 && achados ? <ul className="max-h-52 overflow-y-auto rounded-md border">{achados.map(c => <li key={c.id}><button type="button" className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-[#f4f4f1]" onClick={() => { setEscolhido({ id: c.id, nome: c.nome }); if (!doc && c.documento) setDoc(c.documento); setBusca('') }}><span>{c.nome}</span><span className="text-gray-500">{c.bloqueado ? 'bloqueado' : c.documento ?? c.celular}</span></button></li>)}
          {!achados.length ? <li className="px-3 py-2 text-sm text-gray-500">Ninguém encontrado.</li> : null}</ul> : null}
        <button type="button" className="w-fit text-sm text-[#245ea6] hover:underline" onClick={() => setNovo({ nome: /\d{4}/.test(busca) ? '' : busca.trim(), documento: doc, celular: '' })}>Cadastrar cliente novo</button>
      </>}
      <DialogError error={erro} />
      {!novo ? <div className="erp-dialog-actions"><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={!valido(doc)}>Confirmar</Button></div> : null}
    </form></DialogContent></Dialog>
}

export function DiscountDialog({ carrinho, produto, limite, onClose, onSave }: { carrinho: Carrinho; produto: string | null; limite: number | null; onClose: () => void; onSave: (valor: number) => void }) {
  const item = carrinho.itens.find(i => i.produto_id === produto), base = item ? totais({ ...carrinho, itens: [{ ...item, desconto: 0 }], desconto: 0 }).total : totais(carrinho).subtotal
  const atual = item ? item.desconto : carrinho.desconto, [tipo, setTipo] = useState<'percentual' | 'valor'>('percentual'), [texto, setTexto] = useState(atual ? textoValor(base ? atual / base * 100 : 0) : '')
  const lido = texto.trim() ? lerValor(texto) : 0, valor = lido === null || (tipo === 'percentual' ? lido > 100 : lido > base) ? null : discountAmount(base, lido, tipo)
  const depois = valor === null ? null : totais(item ? { ...carrinho, itens: carrinho.itens.map(i => i === item ? { ...i, desconto: valor } : i) } : { ...carrinho, desconto: valor })
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-sm"><DialogHeader><DialogTitle>{item ? `Desconto em ${item.nome}` : 'Desconto na venda'}</DialogTitle></DialogHeader>
    <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (valor !== null) onSave(valor) }}>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de desconto">{(['percentual', 'valor'] as const).map(t => <button key={t} type="button" role="radio" aria-checked={tipo === t} onClick={() => { setTipo(t); setTexto('') }} className={`h-10 rounded-md border text-sm ${tipo === t ? 'border-[#111] font-medium' : 'border-[#dfdfdc] text-gray-600'}`}>{t === 'percentual' ? 'Em %' : 'Em R$'}</button>)}</div>
      <Field label={tipo === 'percentual' ? 'Desconto (%)' : 'Desconto (R$)'}><input autoFocus className={`${inputClass} h-12 text-lg`} inputMode="decimal" value={texto} placeholder="0" onChange={e => setTexto(e.target.value)} /></Field><AvisoValor texto={texto} />
      <p className="text-sm text-gray-600">{depois ? <>De {currency(depois.bruto)} por <strong>{currency(depois.total)}</strong>.</> : lido === null ? '' : 'O desconto é maior que o valor.'}{depois && limite !== null && depois.percentual > limite + 1e-6 ? ` Acima do seu limite de ${String(limite).replace('.', ',')}%: o supervisor autoriza na hora de receber.` : ''}</p>
      <div className="erp-dialog-actions"><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={valor === null}>Aplicar</Button></div>
    </form></DialogContent></Dialog>
}

export function HeldDialog({ atual, espera, onClose, onGuardar, onRecuperar }: { atual: Carrinho; espera: Carrinho[]; onClose: () => void; onGuardar: () => void; onRecuperar: (chave: string) => void }) {
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Vendas em espera</DialogTitle></DialogHeader>
    <div className="grid gap-4"><Button className="w-fit" disabled={!atual.itens.length} onClick={onGuardar}>Guardar a venda atual</Button>
      {espera.length ? <ul className="divide-y rounded-md border">{espera.map(c => <li key={c.chave} className="flex items-center gap-3 px-3 py-2.5 text-sm"><span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.cliente?.nome ?? c.itens.map(i => i.nome).join(', ')}</span><span className="text-gray-500">{c.itens.length} item(ns) · {currency(totais(c).total)} · {dataHora(c.guardado_em ?? null)}</span></span>
        <Button size="sm" variant="outline" onClick={() => onRecuperar(c.chave)}>Recuperar</Button></li>)}</ul> : <p className="text-sm text-gray-500">Nenhuma venda guardada.</p>}
      <p className="text-xs text-gray-500">Ficam só neste navegador e são apagadas ao fechar o caixa. O CPF da nota não é guardado.</p></div>
  </DialogContent></Dialog>
}

export function MovementDialog({ onClose, onDone }: { onClose: () => void; onDone: (texto: string) => void }) {
  const [tipo, setTipo] = useState<'sangria' | 'suprimento'>('sangria'), [texto, setTexto] = useState(''), [motivo, setMotivo] = useState(''), [erro, setErro] = useState<string | null>(null), [salvando, setSalvando] = useState(false)
  const mutation = useCommercialMutation(), valor = lerValor(texto)
  async function salvar() {
    setSalvando(true); setErro(null)
    try { await erpJson('/api/erp/pdv/movimentos', { method: 'POST', idempotent: true, mutation, body: { tipo, valor, motivo: motivo.trim() } }); onDone(tipo === 'sangria' ? `Sangria de ${currency(valor)} registrada.` : `Suprimento de ${currency(valor)} registrado.`) }
    catch (e) { setErro(errorMessage(e, 'Não foi possível registrar.')); setSalvando(false) }
  }
  return <Dialog open onOpenChange={v => { if (!v) onClose() }}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>Sangria e suprimento</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-1"><div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo">{([['sangria', 'Sangria', 'Tirar da gaveta para o cofre'], ['suprimento', 'Suprimento', 'Pôr troco do cofre na gaveta']] as const).map(([id, nome, ajuda]) =>
      <button key={id} type="button" role="radio" aria-checked={tipo === id} onClick={() => setTipo(id)} className={`rounded-md border p-3 text-left ${tipo === id ? 'border-[#111] bg-[#fafaf8]' : 'border-[#dfdfdc]'}`}><span className="block text-sm font-medium">{nome}</span><span className="text-xs text-gray-500">{ajuda}</span></button>)}</div>
      <Field label="Valor (R$)"><input autoFocus className={`${inputClass} h-12 text-lg`} inputMode="decimal" placeholder="0,00" value={texto} onChange={e => setTexto(e.target.value)} /></Field><AvisoValor texto={texto} />
      <Field label="Motivo"><input className={inputClass} maxLength={500} value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ex.: depósito no banco" /></Field><DialogError error={erro} /></div>
    <DialogActions onCancel={onClose} onConfirm={() => void salvar()} saving={salvando} label="Registrar" disabled={!valor || motivo.trim().length < 3} />
  </DialogContent></Dialog>
}
