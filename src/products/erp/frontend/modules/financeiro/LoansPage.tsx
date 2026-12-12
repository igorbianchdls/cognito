'use client'

import { Fragment, useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState } from '@/products/erp/frontend/components/ErpListControls'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpDateField } from '@/products/erp/frontend/components/ErpDateField'
import { ErpSummaryStrip } from '@/products/erp/frontend/components/ErpSummaryStrip'
import { CatalogPicker, DialogActions, DialogError, ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass, percent, toNumber, type Option } from '../vendas/commercialUi'

type Installment = { numero: number; vencimento: string; amortizacao: number; juros: number; parcela: number; saldo_devedor: number; paga?: boolean; cancelada?: boolean }
type Loan = { id: string; descricao: string; tipo: string; credor: string; valor_principal: number; taxa_mensal: number; parcelas: number; sistema: string; data_contratacao: string; status: string
  pagas: number; saldo_devedor: number; juros_a_pagar: number; proxima: Installment | null; cronograma: Installment[] }
type Preview = { cronograma: Installment[]; total_juros: number; total_pago: number }

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const nextMonth = (date: string) => { const [y, m, d] = date.split('-').map(Number); const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10) }

// Empréstimos e financiamentos: cada parcela vira uma conta a pagar ao credor, rateada entre amortização
// (fora da DRE, só reduz a dívida) e juros (despesa financeira). O saldo devedor cai conforme as parcelas são pagas.
export function LoansPage() {
  const [records, setRecords] = useState<Loan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { setRecords((await erpJson<{ records: Loan[] }>('/api/erp/emprestimos')).records) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar os empréstimos.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const active = records.filter(loan => loan.status !== 'quitado')
  const nextDue = active.map(loan => loan.proxima).filter(Boolean).sort((a, b) => a!.vencimento.localeCompare(b!.vencimento))[0] ?? null
  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Financeiro" title="Empréstimos e financiamentos" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[{ label: 'Novo empréstimo', primary: true, onClick: () => setCreating(true) }]} />
    <ErrorBanner error={error} />
    <ErpSummaryStrip loading={loading && !records.length} cards={[
      { id: 'ativos', label: 'Contratos ativos', value: String(active.length) },
      { id: 'saldo', label: 'Saldo devedor', value: currency(active.reduce((sum, loan) => sum + loan.saldo_devedor, 0)), tone: 'danger' },
      { id: 'juros', label: 'Juros a pagar', value: currency(active.reduce((sum, loan) => sum + loan.juros_a_pagar, 0)), tone: 'warning' },
      { id: 'proxima', label: 'Próxima parcela', value: nextDue ? `${currency(nextDue.parcela)} em ${dateLabel(nextDue.vencimento)}` : '—' },
    ]} />
    <p className="mx-5 mt-2 text-xs text-gray-500 md:mx-8 lg:mx-10">A entrada do dinheiro do empréstimo vem pelo extrato/conciliação bancária. As parcelas ficam em Contas a pagar; a amortização não entra na DRE e os juros entram como despesa financeira.</p>
    <div className="mt-3 min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[960px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Contrato</TableHead><TableHead>Credor</TableHead><TableHead className="text-right">Principal</TableHead><TableHead className="text-right">Taxa</TableHead><TableHead>Parcelas</TableHead><TableHead className="text-right">Saldo devedor</TableHead><TableHead>Próxima</TableHead><TableHead>Situação</TableHead></TableRow></TableHeader>
      <TableBody>
        {loading && !records.length ? <TableRow><TableCell colSpan={8} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : !records.length ? <TableRow><TableCell colSpan={8}><ErpEmptyState title="Nenhum empréstimo" description="Cadastre o contrato para gerar as parcelas com juros e amortização no contas a pagar." /></TableCell></TableRow>
          : records.map(loan => <Fragment key={loan.id}>
            <TableRow className="cursor-pointer" onClick={() => setOpen(open === loan.id ? null : loan.id)}>
              <TableCell><div className="flex items-center gap-1 font-medium">{open === loan.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{loan.descricao}</div>
                <div className="pl-5 text-xs text-gray-500">{loan.tipo === 'financiamento' ? 'Financiamento' : 'Empréstimo'} · {loan.sistema === 'sac' ? 'SAC' : 'Price'} · {dateLabel(loan.data_contratacao)}</div></TableCell>
              <TableCell>{loan.credor}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(loan.valor_principal)}</TableCell>
              <TableCell className="text-right tabular-nums">{percent(loan.taxa_mensal)} a.m.</TableCell>
              <TableCell>{loan.pagas}/{loan.parcelas} pagas</TableCell>
              <TableCell className="text-right font-medium tabular-nums">{currency(loan.saldo_devedor)}</TableCell>
              <TableCell>{loan.proxima ? `${currency(loan.proxima.parcela)} · ${dateLabel(loan.proxima.vencimento)}` : '—'}</TableCell>
              <TableCell><ErpStatusBadge status={loan.status} label={loan.status === 'quitado' ? 'Quitado' : loan.status === 'cancelado' ? 'Cancelado' : 'Ativo'} tone={loan.status === 'quitado' ? 'success' : loan.status === 'cancelado' ? 'default' : 'warning'} /></TableCell>
            </TableRow>
            {open === loan.id ? <TableRow className="hover:bg-transparent"><TableCell colSpan={8} className="bg-[#fbfbfa] p-0"><Schedule rows={loan.cronograma} /></TableCell></TableRow> : null}
          </Fragment>)}
      </TableBody></Table></div>
    {creating ? <LoanDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); void load() }} /> : null}
  </div>
}

function Schedule({ rows }: { rows: Installment[] }) {
  return <div className="max-h-96 overflow-auto px-4 py-2"><table className="w-full text-sm">
    <thead><tr className="text-left text-xs text-gray-500"><th className="py-1">Nº</th><th>Vencimento</th><th className="text-right">Amortização</th><th className="text-right">Juros</th><th className="text-right">Parcela</th><th className="text-right">Saldo depois</th><th className="pl-4">Situação</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.numero} className="border-t border-[#ececea]">
      <td className="py-1">{row.numero}</td><td>{dateLabel(row.vencimento)}</td>
      <td className="text-right tabular-nums">{currency(row.amortizacao)}</td><td className="text-right tabular-nums">{currency(row.juros)}</td>
      <td className="text-right font-medium tabular-nums">{currency(row.parcela)}</td><td className="text-right tabular-nums">{currency(row.saldo_devedor)}</td>
      <td className="pl-4">{row.paga === undefined ? '' : row.paga ? <span className="text-emerald-700">Paga</span> : row.cancelada ? <span className="text-gray-500">Cancelada</span> : row.vencimento < today() ? <span className="text-red-700">Vencida</span> : 'A vencer'}</td>
    </tr>)}</tbody>
  </table></div>
}

function LoanDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [key] = useState(() => crypto.randomUUID())
  const [description, setDescription] = useState('')
  const [kind, setKind] = useState('emprestimo')
  const [creditor, setCreditor] = useState<Option | null>(null)
  const [principal, setPrincipal] = useState('')
  const [rate, setRate] = useState('')
  const [count, setCount] = useState('12')
  const [system, setSystem] = useState('price')
  const [signed, setSigned] = useState(today())
  const [first, setFirst] = useState(nextMonth(today()))
  const [interestCategory, setInterestCategory] = useState<Option | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const principalValue = toNumber(principal), rateValue = toNumber(rate), countValue = Number(count)
  const valid = Boolean(principalValue && principalValue > 0 && rateValue != null && rateValue >= 0 && countValue >= 1 && countValue <= 480)
  useEffect(() => {
    if (!valid) { setPreview(null); return }
    let alive = true
    const timer = setTimeout(() => {
      erpJson<Preview>('/api/erp/emprestimos/simular', { method: 'POST', body: { valor_principal: principalValue, taxa_mensal: rateValue, parcelas: countValue, sistema: system, primeiro_vencimento: first } })
        .then(result => { if (alive) setPreview(result) }).catch(() => { if (alive) setPreview(null) })
    }, 350)
    return () => { alive = false; clearTimeout(timer) }
  }, [valid, principalValue, rateValue, countValue, system, first])

  async function save() {
    if (!creditor) { setError('Escolha o credor (banco ou financeira cadastrada como fornecedor).'); return }
    setSaving(true); setError(null)
    try {
      await erpJson('/api/erp/emprestimos', { method: 'POST', body: { chave_operacao: key, descricao: description.trim(), tipo: kind, credor_id: Number(creditor.id), valor_principal: principalValue,
        taxa_mensal: rateValue, parcelas: countValue, sistema: system, data_contratacao: signed, primeiro_vencimento: first, ...(interestCategory ? { categoria_juros_id: Number(interestCategory.id) } : {}) } })
      onDone()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível cadastrar o empréstimo.')) }
    finally { setSaving(false) }
  }
  const firstRow = preview?.cronograma[0], lastRow = preview?.cronograma[preview.cronograma.length - 1]
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
    <DialogHeader><DialogTitle>Novo empréstimo ou financiamento</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 sm:grid-cols-3">
      <Field label="Descrição" className="sm:col-span-2"><input className={inputClass} maxLength={120} value={description} onChange={event => setDescription(event.target.value)} placeholder="Ex.: Capital de giro Banco X" /></Field>
      <Field label="Tipo"><ErpChoice label="Tipo" value={kind} onChange={setKind} options={[['emprestimo', 'Empréstimo'], ['financiamento', 'Financiamento']]} /></Field>
      <Field label="Credor" className="sm:col-span-3"><CatalogPicker type="fornecedor" label="credor" value={creditor} onChange={setCreditor} /></Field>
      <Field label="Valor contratado (R$)"><input className={inputClass} inputMode="decimal" value={principal} onChange={event => setPrincipal(event.target.value)} /></Field>
      <Field label="Juros ao mês (%)"><input className={inputClass} inputMode="decimal" value={rate} onChange={event => setRate(event.target.value)} placeholder="Ex.: 1,8" /></Field>
      <Field label="Número de parcelas"><input className={inputClass} inputMode="numeric" value={count} onChange={event => setCount(event.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Sistema"><ErpChoice label="Sistema de amortização" value={system} onChange={setSystem} options={[['price', 'Price (parcelas iguais)'], ['sac', 'SAC (amortização constante)']]} /></Field>
      <Field label="Data da contratação"><ErpDateField label="Data da contratação" value={signed} onChange={next => setSigned(next || today())} /></Field>
      <Field label="Primeiro vencimento"><ErpDateField label="Primeiro vencimento" value={first} onChange={next => setFirst(next || nextMonth(today()))} /></Field>
      <Field label="Categoria dos juros (opcional)" className="sm:col-span-3"><CatalogPicker type="categoria" categoryType="despesa" label="categoria dos juros" value={interestCategory} onChange={setInterestCategory} placeholder="Juros e encargos financeiros (padrão)" /></Field>
    </div>
    {preview ? <div className="rounded-md border border-[#e7e7e4]">
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-[#e7e7e4] px-4 py-2 text-sm">
        <span>Parcela: <strong>{system === 'price' ? currency(firstRow?.parcela) : `${currency(firstRow?.parcela)} → ${currency(lastRow?.parcela)}`}</strong></span>
        <span>Total de juros: <strong>{currency(preview.total_juros)}</strong></span>
        <span>Total pago: <strong>{currency(preview.total_pago)}</strong></span>
      </div>
      <Schedule rows={preview.cronograma} />
    </div> : null}
    <DialogError error={error} />
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Cadastrar e gerar parcelas" disabled={!valid || description.trim().length < 2} />
  </DialogContent></Dialog>
}
