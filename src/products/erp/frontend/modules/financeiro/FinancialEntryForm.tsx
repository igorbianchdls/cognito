'use client'

// Nova receita / Nova despesa (padrão de mercado): informações do lançamento, rateio opcional, repetição (despesa),
// condição de pagamento com "Recebido/Pago" já na criação, observações e anexo. Tela cheia com Salvar ▾.
import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'

import { ErpAsyncCatalogSelect } from '@/products/erp/frontend/components/ErpAsyncCatalogSelect'
import { uploadErpAttachment } from '@/products/erp/frontend/components/ErpAttachments'
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFormToggle, ErpFullForm } from '@/products/erp/frontend/components/ErpFullForm'
import { ErpMutation } from '@/products/erp/frontend/services/erpMutation'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { erpClientToday } from '@/products/erp/frontend/services/erpTimeZone'

type Option = { id: string; nome: string; padrao?: boolean }
export type FinancialEntryCatalogs = { categories: Option[]; costCenters: Option[]; financialAccounts: Option[]; paymentMethods: Option[] }
type Split = { categoria_id: string; centro_custo_id: string; valor: string }

/** Aceita 1.234,56 · 1234,56 · 1234.56. */
const parseMoney = (value: string) => { const v = String(value || '').trim(); return Math.round((Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v) || 0) * 100) / 100 }
const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function addMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number)
  const target = new Date(Date.UTC(year, month - 1 + months, 1, 12))
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate()
  target.setUTCDate(Math.min(day, last))
  return target.toISOString().slice(0, 10)
}

export function FinancialEntryForm({ side, open, onOpenChange, catalogs, onSaved, canSettle }: {
  side: 'receber' | 'pagar'; open: boolean; onOpenChange: (open: boolean) => void
  catalogs: FinancialEntryCatalogs; onSaved: () => Promise<void> | void; canSettle: boolean
}) {
  const receita = side === 'receber'
  const blank = () => ({
    partyId: '', partyName: '', competence: erpClientToday(), description: '', amount: '', categoryId: '', costCenterId: '', reference: '',
    installments: 1, dueDate: erpClientToday(), methodId: '', accountId: catalogs.financialAccounts.find(item => item.padrao)?.id || catalogs.financialAccounts[0]?.id || '',
    settled: false, notes: '', file: null as File | null,
    split: false, splits: [{ categoria_id: '', centro_custo_id: '', valor: '' }] as Split[],
    repeat: false, frequency: 'mes', interval: 1, endType: 'ocorrencias' as 'ocorrencias' | 'data' | 'indeterminado', occurrences: 12, endDate: '',
  })
  const [form, setForm] = useState(blank)
  const [tab, setTab] = useState<'obs' | 'anexo'>('obs')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A tela monta o formulário só quando aberto, então cada abertura começa limpa.
  const set = <K extends keyof ReturnType<typeof blank>>(key: K, value: ReturnType<typeof blank>[K]) => setForm(current => ({ ...current, [key]: value }))

  const total = parseMoney(form.amount)
  const parts = useMemo(() => {
    const count = Math.min(48, Math.max(1, form.installments))
    // Parcelas iguais; a última absorve os centavos que sobram.
    const base = Math.floor((total * 100) / count) / 100
    const last = Number((total - base * (count - 1)).toFixed(2))
    return Array.from({ length: count }, (_, index) => ({
      numero_parcela: index + 1, descricao: `Parcela ${index + 1}`, data_vencimento: addMonths(form.dueDate, index), valor: index === count - 1 ? last : base,
    }))
  }, [form.dueDate, form.installments, total])
  const splitTotal = form.splits.reduce((sum, row) => sum + parseMoney(row.valor), 0)

  function validate() {
    if (!form.partyId) return `Escolha o ${receita ? 'cliente' : 'fornecedor'}.`
    if (!form.description.trim()) return 'Informe a descrição.'
    if (!(total > 0)) return 'Informe um valor maior que zero.'
    if (!form.split && !form.categoryId) return 'Escolha a categoria.'
    if (form.split) {
      if (form.splits.some(row => !row.categoria_id || !(parseMoney(row.valor) > 0))) return 'No rateio, cada linha precisa de categoria e valor.'
      if (Math.round(splitTotal * 100) !== Math.round(total * 100)) return `O rateio soma ${brl(splitTotal)}; precisa somar ${brl(total)}.`
    }
    if (form.settled && form.installments > 1) return `"${receita ? 'Recebido' : 'Pago'}" vale só para lançamento à vista.`
    if (form.settled && !form.accountId) return `Escolha a conta de ${receita ? 'recebimento' : 'pagamento'}.`
    return null
  }

  async function save(again: boolean) {
    const problem = validate()
    if (problem) { setError(problem); return }
    setSaving(true); setError(null)
    const category = form.split ? form.splits[0].categoria_id : form.categoryId
    const splits = form.split ? form.splits.map(row => ({ categoria_id: row.categoria_id, centro_custo_id: row.centro_custo_id || null, valor: parseMoney(row.valor) })) : []
    let titleId = '', firstInstallment = ''
    try {
      if (receita) {
        const body = await parseErpResponse<{ record?: { id: string }; installments?: Array<{ id: string }> }>(await fetch('/api/erp/titulos/receber', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ values: {
            cliente_id: Number(form.partyId), descricao: form.description.trim(), valor_total: total, data_competencia: form.competence, data_emissao: form.competence,
            categoria_id: Number(category), ...(form.costCenterId ? { centro_custo_id: Number(form.costCenterId) } : {}),
            ...(form.accountId ? { conta_financeira_id: Number(form.accountId) } : {}), ...(form.reference.trim() ? { numero_documento: form.reference.trim() } : {}),
            ...(form.notes.trim() ? { observacoes: form.notes.trim() } : {}), parcelas: parts.map(p => ({ data_vencimento: p.data_vencimento, valor: p.valor })),
          } }),
        }))
        titleId = String(body.record?.id || ''); firstInstallment = String(body.installments?.[0]?.id || '')
        if (splits.length) await new ErpMutation(undefined, true).submit('/api/erp/financeiro/rateios', { values: { lado: 'receber', conta_id: titleId, rateios: splits } })
      } else {
        const body = await parseErpResponse<{ id: string; conta_id?: string }>(await fetch('/api/erp/contas-a-pagar', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ values: {
            fornecedor_id: form.partyId, descricao: form.description.trim(), valor_total: total, numero_documento: form.reference.trim() || undefined,
            data_competencia: form.competence, data_emissao: form.competence, data_vencimento: form.dueDate,
            categoria_id: category, centro_custo_id: form.costCenterId, conta_financeira_id: form.accountId, metodo_pagamento_id: form.methodId,
            observacoes: form.notes.trim(), parcelas: parts, rateios: splits.length ? splits : undefined, repetir: form.repeat,
            recorrencia: form.repeat ? { frequencia: form.frequency, intervalo: form.interval, termino_tipo: form.endType,
              quantidade_ocorrencias: form.endType === 'ocorrencias' ? form.occurrences : undefined, termino_em: form.endType === 'data' ? form.endDate : undefined } : undefined,
          } }),
        }))
        titleId = String(body.conta_id || ''); firstInstallment = String(body.id)
      }
    } catch (cause) {
      setSaving(false)
      setError(cause instanceof Error ? cause.message : `Não foi possível salvar a ${receita ? 'receita' : 'despesa'}.`)
      return
    }
    // Lançamento salvo; anexo e baixa são passos seguintes (avisam sem desfazer o lançamento).
    const problems: string[] = []
    if (form.file && titleId) {
      try { await uploadErpAttachment(receita ? 'conta_receber' : 'conta_pagar', titleId, form.file) }
      catch (cause) { problems.push(`o anexo não foi enviado (${cause instanceof Error ? cause.message : 'tente pelo histórico'})`) }
    }
    if (form.settled && firstInstallment) {
      try {
        await new ErpMutation(undefined, true).submit(`/api/erp/${receita ? 'contas-receber-parcelas' : 'contas-pagar-parcelas'}/${firstInstallment}/baixar`, { values: {
          valor: total, data_pagamento: form.dueDate, conta_financeira_id: form.accountId, metodo_pagamento_id: form.methodId || undefined,
        } })
      } catch (cause) { problems.push(`não foi possível marcar como ${receita ? 'recebida' : 'paga'} (${cause instanceof Error ? cause.message : 'faça pela lista'})`) }
    }
    await onSaved()
    setSaving(false)
    if (problems.length) { setError(`${receita ? 'Receita' : 'Despesa'} salva, mas ${problems.join(' e ')}.`); return }
    if (again) { setForm(blank()); setError(null) } else onOpenChange(false)
  }

  const options = (list: Option[]) => list.map(item => <option key={item.id} value={item.id}>{item.nome}</option>)
  return <ErpFullForm open={open} onOpenChange={onOpenChange} title={receita ? 'Nova receita' : 'Nova despesa'} saving={saving} error={error}
    cancelLabel="Voltar" onSubmit={() => save(false)} saveMenu={[{ label: `Salvar e criar outra`, onSelect: () => void save(true) }]}>
    <ErpFormSection title="Informações do lançamento">
      <ErpFormGrid cols={4}>
        <ErpFormField label={receita ? 'Cliente' : 'Fornecedor'} required>
          <ErpAsyncCatalogSelect type={receita ? 'cliente' : 'fornecedor'} creatable value={form.partyId} selectedLabel={form.partyName}
            onChange={(id, record) => setForm(current => ({ ...current, partyId: id, partyName: record.nome }))} />
        </ErpFormField>
        <ErpFormField label="Data de competência" required help="Mês em que a receita ou despesa entra no resultado (DRE), mesmo que o pagamento seja em outra data.">
          <input type="date" className="erp-field" value={form.competence} onChange={event => set('competence', event.target.value)} />
        </ErpFormField>
        <ErpFormField label="Descrição" required><input className="erp-field" value={form.description} maxLength={200} onChange={event => set('description', event.target.value)} /></ErpFormField>
        <ErpFormField label="Valor" required><div className="erp-field-money"><span>R$</span><input className="erp-field" inputMode="decimal" placeholder="0,00" value={form.amount} onChange={event => set('amount', event.target.value)} /></div></ErpFormField>
      </ErpFormGrid>
      <div className="mt-4 grid gap-4 md:grid-cols-[auto_1fr_1fr_1fr] md:items-end">
        <ErpFormToggle label="Habilitar rateio" checked={form.split} onChange={value => set('split', value)} />
        {form.split ? null : <>
          <ErpFormField label="Categoria" required help="Classifica o lançamento no resultado (DRE). Escolha a categoria mais específica.">
            <select className="erp-field" value={form.categoryId} onChange={event => set('categoryId', event.target.value)}><option value="">Selecione</option>{options(catalogs.categories)}</select>
          </ErpFormField>
          <ErpFormField label="Centro de custo" help="Área, projeto ou unidade a que o lançamento pertence.">
            <select className="erp-field" value={form.costCenterId} onChange={event => set('costCenterId', event.target.value)}><option value="">Nenhum</option>{options(catalogs.costCenters)}</select>
          </ErpFormField>
        </>}
        <ErpFormField label="Código de referência" help="Número da nota, boleto ou outro documento que identifica o lançamento.">
          <input className="erp-field" maxLength={60} value={form.reference} onChange={event => set('reference', event.target.value)} />
        </ErpFormField>
      </div>
      {form.split ? <div className="mt-4 grid gap-2">
        {form.splits.map((row, index) => <div key={index} className="grid gap-2 md:grid-cols-[1fr_1fr_180px_40px] md:items-end">
          <ErpFormField label="Categoria" required><select className="erp-field" value={row.categoria_id} onChange={event => set('splits', form.splits.map((item, i) => i === index ? { ...item, categoria_id: event.target.value } : item))}><option value="">Selecione</option>{options(catalogs.categories)}</select></ErpFormField>
          <ErpFormField label="Centro de custo"><select className="erp-field" value={row.centro_custo_id} onChange={event => set('splits', form.splits.map((item, i) => i === index ? { ...item, centro_custo_id: event.target.value } : item))}><option value="">Nenhum</option>{options(catalogs.costCenters)}</select></ErpFormField>
          <ErpFormField label="Valor" required><div className="erp-field-money"><span>R$</span><input className="erp-field" inputMode="decimal" value={row.valor} onChange={event => set('splits', form.splits.map((item, i) => i === index ? { ...item, valor: event.target.value } : item))} /></div></ErpFormField>
          <button type="button" aria-label="Remover linha do rateio" disabled={form.splits.length === 1} className="mb-2 text-[#5f6670] disabled:opacity-30" onClick={() => set('splits', form.splits.filter((_, i) => i !== index))}><Trash2 className="size-4" /></button>
        </div>)}
        <div className="flex items-center justify-between text-[13px]">
          <button type="button" className="inline-flex items-center gap-1 font-medium text-[#1f6feb]" onClick={() => set('splits', [...form.splits, { categoria_id: '', centro_custo_id: '', valor: '' }])}><Plus className="size-4" />Adicionar categoria</button>
          <span className={Math.round(splitTotal * 100) === Math.round(total * 100) ? 'text-[#1a8a3c]' : 'text-rose-600'}>Rateado {brl(splitTotal)} de {brl(total)}</span>
        </div>
      </div> : null}
    </ErpFormSection>

    <ErpFormSection title="Condição de pagamento" aside={receita ? null : <ErpFormToggle label="Repetir lançamento?" checked={form.repeat} onChange={value => set('repeat', value)} />}>
      {form.repeat ? <div className="mb-4 grid gap-4 rounded-md bg-[#f6f8fb] p-3 md:grid-cols-4">
        <ErpFormField label="Repetir a cada"><div className="flex gap-2"><input type="number" min={1} className="erp-field w-20" value={form.interval} onChange={event => set('interval', Math.max(1, Number(event.target.value)))} />
          <select className="erp-field" value={form.frequency} onChange={event => set('frequency', event.target.value)}><option value="dia">dia(s)</option><option value="semana">semana(s)</option><option value="mes">mês(es)</option><option value="ano">ano(s)</option></select></div></ErpFormField>
        <ErpFormField label="Término"><select className="erp-field" value={form.endType} onChange={event => set('endType', event.target.value as typeof form.endType)}><option value="ocorrencias">Após um número de vezes</option><option value="data">Em uma data</option><option value="indeterminado">Sem término</option></select></ErpFormField>
        {form.endType === 'ocorrencias' ? <ErpFormField label="Quantidade de vezes" hint="Inclui este lançamento."><input type="number" min={1} max={366} className="erp-field" value={form.occurrences} onChange={event => set('occurrences', Number(event.target.value))} /></ErpFormField> : null}
        {form.endType === 'data' ? <ErpFormField label="Última data"><input type="date" className="erp-field" min={form.competence} value={form.endDate} onChange={event => set('endDate', event.target.value)} /></ErpFormField> : null}
      </div> : null}
      <div className="grid gap-4 md:grid-cols-[140px_180px_1fr_1fr_auto] md:items-end">
        <ErpFormField label="Parcelamento" required><select className="erp-field" value={form.installments} onChange={event => { const n = Number(event.target.value); setForm(current => ({ ...current, installments: n, settled: n > 1 ? false : current.settled })) }}>
          {Array.from({ length: 48 }, (_, i) => <option key={i + 1} value={i + 1}>{i === 0 ? 'À vista' : `${i + 1}x`}</option>)}</select></ErpFormField>
        <ErpFormField label={form.installments > 1 ? '1º vencimento' : 'Vencimento'} required><input type="date" className="erp-field" value={form.dueDate} onChange={event => set('dueDate', event.target.value)} /></ErpFormField>
        <ErpFormField label="Forma de pagamento"><select className="erp-field" value={form.methodId} onChange={event => set('methodId', event.target.value)}><option value="">Selecione</option>{options(catalogs.paymentMethods)}</select></ErpFormField>
        <ErpFormField label={receita ? 'Conta de recebimento' : 'Conta de pagamento'}><select className="erp-field" value={form.accountId} onChange={event => set('accountId', event.target.value)}><option value="">Selecione</option>{options(catalogs.financialAccounts)}</select></ErpFormField>
        <label className="mb-2.5 flex items-center gap-2 text-[14px]" title={form.installments > 1 ? 'Disponível no lançamento à vista' : `Registra o ${receita ? 'recebimento' : 'pagamento'} na data de vencimento`}>
          <input type="checkbox" className="size-4" disabled={!canSettle || form.installments > 1} checked={form.settled} onChange={event => set('settled', event.target.checked)} />{receita ? 'Recebido' : 'Pago'}
        </label>
      </div>
      {form.installments > 1 && total > 0 ? <p className="mt-3 text-[13px] text-[#5f6670]">{form.installments} parcelas: {parts.map(p => `${p.data_vencimento.split('-').reverse().join('/')} ${brl(p.valor)}`).join(' · ')}</p> : null}

      <div className="mt-5 border-b border-[#e6e9ee]" role="tablist">
        {([['obs', 'Observações'], ['anexo', 'Anexo']] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
          className={`w-40 border-b-2 pb-2 text-[14px] font-medium ${tab === id ? 'border-[#1f6feb] text-[#1f6feb]' : 'border-transparent text-[#3d434a]'}`}>{label}</button>)}
      </div>
      {tab === 'obs'
        ? <ErpFormField label="Observações" hint="Descreva informações relevantes sobre este lançamento." className="mt-3"><textarea className="erp-field" maxLength={2000} value={form.notes} onChange={event => set('notes', event.target.value)} /></ErpFormField>
        : <ErpFormField label="Arquivo" hint="Imagem ou PDF (nota, boleto, comprovante)." className="mt-3"><input type="file" accept="image/*,application/pdf" onChange={event => set('file', event.target.files?.[0] ?? null)} />{form.file ? <span className="text-[13px]">{form.file.name}</span> : null}</ErpFormField>}
    </ErpFormSection>
  </ErpFullForm>
}
