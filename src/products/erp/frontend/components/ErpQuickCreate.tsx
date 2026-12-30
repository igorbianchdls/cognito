'use client'

// Cadastro rápido sem sair do formulário ("Selecione ou crie"): cliente, fornecedor, produto ou serviço com os
// campos mínimos. O cadastro completo continua na tela de cadastros.
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import type { ErpCatalogRecord } from './ErpAsyncCatalogSelect'

export type QuickCreateType = 'cliente' | 'fornecedor' | 'produto' | 'servico'
const ENDPOINT: Record<QuickCreateType, string> = { cliente: 'clientes', fornecedor: 'fornecedores', produto: 'produtos', servico: 'servicos' }
const TITLE: Record<QuickCreateType, string> = { cliente: 'Novo cliente', fornecedor: 'Novo fornecedor', produto: 'Novo produto', servico: 'Novo serviço' }

export function ErpQuickCreate({ type, initialName, open, onClose, onCreated }: {
  type: QuickCreateType; initialName: string; open: boolean; onClose: () => void; onCreated: (record: ErpCatalogRecord) => void
}) {
  const person = type === 'cliente' || type === 'fornecedor'
  const [values, setValues] = useState({ nome: '', tipo: 'PJ', documento: '', email: '', telefone: '', sku: '', preco: '', unidade_medida: 'UN' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setValues(current => ({ ...current, nome: initialName, documento: '', email: '', telefone: '', sku: '', preco: '' })); setError('') } }, [initialName, open])
  const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues(current => ({ ...current, [key]: event.target.value }))

  async function save() {
    setSaving(true); setError('')
    try {
      const payload: Record<string, unknown> = person
        ? { nome: values.nome, tipo: values.tipo, documento: values.documento, email: values.email, telefone: values.telefone, status: 'ativo' }
        : type === 'produto'
          ? { nome: values.nome, sku: values.sku || values.nome.slice(0, 40), preco: values.preco || '0', unidade_medida: values.unidade_medida || 'UN', categoria: '', status: 'ativo' }
          : { nome: values.nome, preco: values.preco || '0', status: 'ativo' }
      const body = await parseErpResponse<{ id?: string | number; record?: { id?: string | number } }>(await fetch(`/api/erp/${ENDPOINT[type]}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ values: payload }),
      }))
      const id = String(body.record?.id ?? body.id ?? '')
      if (!id) throw new Error('Cadastro criado, mas sem identificação. Busque pelo nome.')
      onCreated({ id, nome: values.nome, documento: values.documento || undefined, codigo: values.sku || undefined, unidade: values.unidade_medida, valor_padrao: Number(values.preco || 0), email: values.email || undefined, telefone: values.telefone || undefined })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível cadastrar.') }
    finally { setSaving(false) }
  }

  const field = 'erp-field'
  return <Dialog open={open} onOpenChange={next => { if (!next && !saving) onClose() }}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>{TITLE[type]}</DialogTitle></DialogHeader>
      <div className="grid gap-3 py-1 sm:grid-cols-2">
        <label className="grid gap-1 text-[13px] sm:col-span-2">Nome<span className="sr-only"> obrigatório</span><input className={field} value={values.nome} onChange={set('nome')} autoFocus /></label>
        {person ? <>
          <label className="grid gap-1 text-[13px]">Tipo de pessoa<select className={field} value={values.tipo} onChange={set('tipo')}><option value="PJ">Jurídica</option><option value="PF">Física</option></select></label>
          <label className="grid gap-1 text-[13px]">{values.tipo === 'PF' ? 'CPF' : 'CNPJ'}<input className={field} value={values.documento} onChange={set('documento')} inputMode="numeric" /></label>
          <label className="grid gap-1 text-[13px]">E-mail<input className={field} type="email" value={values.email} onChange={set('email')} /></label>
          <label className="grid gap-1 text-[13px]">Telefone<input className={field} value={values.telefone} onChange={set('telefone')} /></label>
        </> : <>
          {type === 'produto' ? <label className="grid gap-1 text-[13px]">Código (SKU)<input className={field} value={values.sku} onChange={set('sku')} /></label> : null}
          <label className="grid gap-1 text-[13px]">Valor de venda (R$)<input className={field} inputMode="decimal" value={values.preco} onChange={set('preco')} /></label>
          {type === 'produto' ? <label className="grid gap-1 text-[13px]">Unidade<input className={field} value={values.unidade_medida} onChange={event => setValues(current => ({ ...current, unidade_medida: event.target.value.toUpperCase() }))} /></label> : null}
        </>}
        <p className="text-[12px] text-[#6f757c] sm:col-span-2">Os demais dados podem ser completados depois no cadastro.</p>
        {error ? <p role="alert" className="text-[13px] text-rose-700 sm:col-span-2">{error}</p> : null}
      </div>
      <DialogFooter><Button variant="outline" disabled={saving} onClick={onClose}>Cancelar</Button><Button disabled={saving || !values.nome.trim()} onClick={() => void save()}>{saving ? <Loader2 className="size-4 animate-spin" /> : null}Cadastrar</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}
