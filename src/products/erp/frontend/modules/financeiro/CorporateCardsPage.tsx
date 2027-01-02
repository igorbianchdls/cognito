'use client'

import { readTextFile } from '@/products/erp/frontend/services/readTextFile'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { cardAccountHref } from './cardRoutes'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpRowActions } from '@/products/erp/frontend/components/ErpListControls'
import { ErpEmptyState as ErpEmptyAction } from '@/products/erp/frontend/components/ErpEmptyState'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpDateField } from '@/products/erp/frontend/components/ErpDateField'
import { ErpSummaryStrip } from '@/products/erp/frontend/components/ErpSummaryStrip'
import { CatalogPicker, DialogActions, DialogError, ErrorBanner, Field, currency, dateLabel, erpJson, errorMessage, inputClass, toNumber, type Option } from '../vendas/commercialUi'

type Card = { id: string; nome: string; final: string | null; emissor_id: string; emissor: string; dia_fechamento: number; dia_vencimento: number; limite: number | null
  conta_financeira_id: string | null; categoria_padrao_id: string | null; ativo: boolean; em_aberto: number; conta_cartao_id: string | null }
type Entry = { id: string; cartao_id: string; data: string; descricao: string; valor: number; categoria_id: string | null; categoria: string | null; competencia: string; parcela: number; parcelas: number; fatura_id: string | null }
type Invoice = { id: string; cartao_id: string; competencia: string; vencimento: string; total: number; total_banco: number | null; diferenca: number | null; conta_pagar_id: string | null; paga: boolean }
type Result = { cartoes: Card[]; lancamentos: Entry[]; faturas: Invoice[] }

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const shiftMonth = (month: string, offset: number) => { const [y, m] = month.split('-').map(Number); const date = new Date(Date.UTC(y, m - 1 + offset, 1)); return date.toISOString().slice(0, 7) }
const monthLabel = (month: string) => { const text = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`)); return text.charAt(0).toUpperCase() + text.slice(1) }

// Fatura do cartão de crédito da empresa (o cartão do banco; aqui não se emite cartão): lança as compras à mão ou
// importa o arquivo da fatura (OFX ou CSV do banco), fecha a fatura do mês gerando uma conta a pagar ao emissor com
// rateio por categoria, e confere com o total do banco.
// Como no Conta Azul, o cartão é uma conta financeira do tipo cartão: a página abre pela conta (?conta=<id>), em
// Contas bancárias; uma conta de cartão ainda sem fechamento e vencimento mostra primeiro o formulário do cartão.
export function CorporateCardsPage() {
  const confirm = useErpConfirmation()
  const router = useRouter()
  const accountId = useSearchParams().get('conta') ?? ''
  const [account, setAccount] = useState<{ id: string; nome: string } | null>(null)
  const [data, setData] = useState<Result | null>(null)
  const [cardId, setCardId] = useState('')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editingCard, setEditingCard] = useState<Card | 'novo' | null>(null)
  const [addingEntry, setAddingEntry] = useState(false)
  const [closing, setClosing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [checking, setChecking] = useState<Invoice | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const result = await erpJson<Result>(`/api/erp/cartoes-corporativos?mes=${month}`)
      setData(result)
      const linked = accountId ? result.cartoes.find(item => item.conta_cartao_id === accountId) : undefined
      setCardId(current => linked ? linked.id : current && result.cartoes.some(card => card.id === current) ? current : result.cartoes.find(card => card.ativo)?.id ?? result.cartoes[0]?.id ?? '')
      if (accountId && !linked) {
        const found = await erpJson<{ record: { id: string; nome: string } }>(`/api/erp/contas-financeiras/${encodeURIComponent(accountId)}`).catch(() => null)
        setAccount(found?.record ? { id: String(found.record.id), nome: String(found.record.nome) } : null)
      } else setAccount(null)
    } catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar os cartões.')) }
    finally { setLoading(false) }
  }, [month, accountId])
  useEffect(() => { void load() }, [load])

  const card = data?.cartoes.find(item => item.id === cardId) ?? null
  const entries = useMemo(() => (data?.lancamentos ?? []).filter(entry => entry.cartao_id === cardId && entry.competencia === month), [data, cardId, month])
  const invoice = data?.faturas.find(item => item.cartao_id === cardId && item.competencia === month) ?? null
  const total = entries.reduce((sum, entry) => sum + entry.valor, 0)
  const withoutCategory = entries.filter(entry => !entry.categoria_id).length
  const history = (data?.faturas ?? []).filter(item => item.cartao_id === cardId)

  async function reopenInvoice(item: Invoice) {
    if (!(await confirm({ title: 'Reabrir fatura', description: `Reabrir a fatura de ${monthLabel(item.competencia)}? A conta a pagar dela é excluída e as compras voltam a ficar abertas para corrigir e fechar de novo.`, confirmLabel: 'Reabrir' }))) return
    try { await erpJson(`/api/erp/cartoes-corporativos/faturas/${item.id}/reabrir`, { method: 'POST', body: {} }); setMonth(item.competencia); await load() }
    catch (reopenError) { setError(errorMessage(reopenError, 'Não foi possível reabrir a fatura.')) }
  }
  async function removeEntry(entry: Entry) {
    if (!(await confirm({ title: 'Excluir lançamento', description: entry.parcelas > 1 ? 'Excluir esta compra e todas as parcelas ainda não faturadas?' : 'Excluir este lançamento?', confirmLabel: 'Excluir' }))) return
    try { await erpJson(`/api/erp/cartoes-corporativos/lancamentos/${entry.id}`, { method: 'DELETE' }); void load() }
    catch (removeError) { setError(errorMessage(removeError, 'Não foi possível excluir o lançamento.')) }
  }

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Contas bancárias" title={card ? `Cartão de crédito · ${card.nome}` : 'Cartão de crédito'} menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <div className="mx-5 mt-1 text-[14px] md:mx-8 lg:mx-10"><Link href="/erp/financeiro/contas-financeiras" className="text-[#245ea6] hover:underline">← Contas bancárias</Link></div>
    <ErpActionBar actions={account && !card ? [] : card ? [
      { label: 'Lançar compra', primary: true, onClick: () => setAddingEntry(true), disabled: Boolean(invoice) },
      { label: 'Importar fatura (OFX/CSV)', onClick: () => setImporting(true), disabled: Boolean(invoice) },
      { label: invoice ? 'Fatura fechada' : 'Fechar fatura', onClick: () => setClosing(true), disabled: Boolean(invoice) || !entries.length },
      { label: 'Editar cartão', onClick: () => setEditingCard(card) },
    ] : []} />
    <ErrorBanner error={error} />
    {loading && !data ? <div className="flex h-40 items-center justify-center"><Loader2 className="size-5 animate-spin" /></div>
      : account ? <div className="px-5 py-6 md:px-8 lg:px-10"><ErpEmptyAction title={`Configure o cartão ${account.nome}`} description="Informe o banco emissor e os dias de fechamento e vencimento para lançar as compras, importar e fechar as faturas." actionLabel="Configurar cartão" onAction={() => setEditingCard('novo')} /></div>
      : !data?.cartoes.length ? <div className="px-5 py-6 md:px-8 lg:px-10"><ErpEmptyAction title="Nenhum cartão de crédito" description="Cadastre o cartão em Contas bancárias › Nova conta bancária › Cartão de crédito." actionLabel="Ir para Contas bancárias" onAction={() => router.push('/erp/financeiro/contas-financeiras')} /></div>
      : <>
        <div className="mx-5 mt-4 flex flex-wrap items-end gap-3 md:mx-8 lg:mx-10">
          <Field label="Cartão" className="w-72"><ErpChoice label="Cartão" value={cardId} onChange={next => { const chosen = data.cartoes.find(item => item.id === next); if (chosen?.conta_cartao_id) router.replace(cardAccountHref(chosen.conta_cartao_id)); else setCardId(next) }} options={data.cartoes.map(item => [item.id, `${item.nome}${item.final ? ` •••• ${item.final}` : ''}${item.ativo ? '' : ' (inativo)'}`] as [string, string])} /></Field>
          <div className="flex items-center gap-1" role="group" aria-label="Mês da fatura">
            <button type="button" aria-label="Mês anterior" className="rounded-md border border-[#dfdfdc] p-2" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft className="size-4" /></button>
            <span className="min-w-40 text-center text-sm font-medium">Fatura de {monthLabel(month)}</span>
            <button type="button" aria-label="Próximo mês" className="rounded-md border border-[#dfdfdc] p-2" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight className="size-4" /></button>
          </div>
          {invoice ? <ErpStatusBadge status={invoice.paga ? 'pago' : 'aberto'} label={invoice.paga ? 'Fatura paga' : `Fechada · vence ${dateLabel(invoice.vencimento)}`} tone={invoice.paga ? 'success' : 'warning'} /> : null}
        </div>
        {card ? <ErpSummaryStrip cards={[
          { id: 'total', label: invoice ? 'Total da fatura' : 'Total até agora', value: currency(invoice?.total ?? total) },
          { id: 'lancamentos', label: 'Lançamentos', value: String(entries.length) },
          { id: 'sem', label: 'Sem categoria', value: String(withoutCategory), tone: withoutCategory ? 'warning' : undefined },
          { id: 'limite', label: 'Limite', value: card.limite ? currency(card.limite) : 'Sem limite' },
          { id: 'banco', label: 'Diferença do banco', value: invoice?.diferenca == null ? '—' : currency(invoice.diferenca), tone: invoice?.diferenca ? 'danger' : undefined },
        ]} /> : null}
        <p className="mx-5 mt-2 text-xs text-gray-500 md:mx-8 lg:mx-10">{card ? `Fecha dia ${card.dia_fechamento}, vence dia ${card.dia_vencimento}, emissor ${card.emissor}. Compras depois do fechamento vão para a fatura seguinte.` : ''}</p>
        <div className="mt-3 min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[760px] border-b border-[#e7e7e4]">
          <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Descrição</TableHead><TableHead>Data</TableHead><TableHead>Categoria</TableHead><TableHead>Parcela</TableHead><TableHead className="text-right">Valor</TableHead><TableHead className="w-16" /></TableRow></TableHeader>
          <TableBody>
            {!entries.length ? <TableRow><TableCell colSpan={6}><ErpEmptyState title="Nenhum lançamento nesta fatura" description={invoice ? undefined : 'Lance as compras do cartão; as parceladas aparecem nas faturas seguintes automaticamente.'} /></TableCell></TableRow>
              : entries.map(entry => <TableRow key={entry.id}>
                <TableCell className="font-medium">{entry.descricao}</TableCell><TableCell>{dateLabel(entry.data)}</TableCell>
                <TableCell>{entry.categoria ?? <span className="text-amber-700">Sem categoria</span>}</TableCell>
                <TableCell>{entry.parcelas > 1 ? `${entry.parcela}/${entry.parcelas}` : 'À vista'}</TableCell>
                <TableCell className={`text-right tabular-nums ${entry.valor < 0 ? 'text-emerald-700' : ''}`}>{currency(entry.valor)}</TableCell>
                <TableCell className="text-right"><ErpRowActions items={[!entry.fatura_id && { label: 'Excluir', destructive: true, onClick: () => void removeEntry(entry) }]} /></TableCell>
              </TableRow>)}
          </TableBody></Table></div>
        {history.length ? <section className="mx-5 mt-6 md:mx-8 lg:mx-10">
          <h2 className="mb-2 text-sm font-semibold">Faturas fechadas</h2>
          <div className="overflow-x-auto"><Table className="erp-workspace-table min-w-[640px] border-b border-[#e7e7e4]">
            <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead>Mês</TableHead><TableHead>Vencimento</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Banco</TableHead><TableHead>Situação</TableHead><TableHead className="w-16" /></TableRow></TableHeader>
            <TableBody>{history.map(item => <TableRow key={item.id}>
              <TableCell>{monthLabel(item.competencia)}</TableCell><TableCell>{dateLabel(item.vencimento)}</TableCell>
              <TableCell className="text-right tabular-nums">{currency(item.total)}</TableCell>
              <TableCell className="text-right tabular-nums">{item.total_banco == null ? '—' : currency(item.total_banco)}{item.diferenca ? <span className="ml-1 text-xs text-red-700">({currency(item.diferenca)})</span> : null}</TableCell>
              <TableCell><ErpStatusBadge status={item.paga ? 'pago' : 'aberto'} label={item.paga ? 'Paga' : 'Em aberto'} tone={item.paga ? 'success' : 'warning'} /></TableCell>
              <TableCell className="text-right"><ErpRowActions items={[
                { label: 'Conferir com o banco', onClick: () => setChecking(item) },
                { label: 'Reabrir fatura', disabled: item.paga, onClick: () => void reopenInvoice(item) },
                Boolean(item.conta_pagar_id) && { label: 'Abrir contas a pagar', onClick: () => router.push('/erp/financeiro/contas-a-pagar') },
              ]} /></TableCell>
            </TableRow>)}</TableBody>
          </Table></div>
        </section> : null}
      </>}
    {editingCard ? <CardDialog card={editingCard === 'novo' ? null : editingCard} account={editingCard === 'novo' ? account : null} onClose={() => setEditingCard(null)} onDone={id => { setEditingCard(null); setCardId(id); void load() }} /> : null}
    {addingEntry && card ? <EntryDialog card={card} onClose={() => setAddingEntry(false)} onDone={() => { setAddingEntry(false); void load() }} /> : null}
    {importing && card ? <ImportDialog card={card} month={month} onClose={() => setImporting(false)} onDone={() => { setImporting(false); void load() }} /> : null}
    {closing && card ? <CloseDialog card={card} month={month} total={total} withoutCategory={withoutCategory} onClose={() => setClosing(false)} onDone={() => { setClosing(false); void load() }} /> : null}
    {checking ? <CheckDialog invoice={checking} onClose={() => setChecking(null)} onDone={() => { setChecking(null); void load() }} /> : null}
  </div>
}

function CardDialog({ card, account, onClose, onDone }: { card: Card | null; account?: { id: string; nome: string } | null; onClose: () => void; onDone: (id: string) => void }) {
  const [nome, setNome] = useState(card?.nome ?? account?.nome ?? '')
  const [final, setFinal] = useState(card?.final ?? '')
  const [issuer, setIssuer] = useState<Option | null>(card ? { id: card.emissor_id, nome: card.emissor } : null)
  const [closingDay, setClosingDay] = useState(String(card?.dia_fechamento ?? 5))
  const [dueDay, setDueDay] = useState(String(card?.dia_vencimento ?? 15))
  const [limit, setLimit] = useState(card?.limite == null ? '' : String(card.limite).replace('.', ','))
  const [category, setCategory] = useState<Option | null>(null)
  const [active, setActive] = useState(card?.ativo ?? true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const days = Array.from({ length: 28 }, (_, index) => [String(index + 1), `Dia ${index + 1}`] as [string, string])
  async function save() {
    if (!issuer) { setError('Escolha o banco emissor (cadastrado como fornecedor).'); return }
    setSaving(true); setError(null)
    const body = { nome: nome.trim(), final: final.trim() || null, emissor_id: Number(issuer.id), dia_fechamento: Number(closingDay), dia_vencimento: Number(dueDay), limite: toNumber(limit),
      categoria_padrao_id: category ? Number(category.id) : card?.categoria_padrao_id ? Number(card.categoria_padrao_id) : null,
      conta_financeira_id: card?.conta_financeira_id ? Number(card.conta_financeira_id) : null, ativo: active,
      ...(account ? { conta_cartao_id: Number(account.id) } : {}) }
    try {
      const result = await erpJson<{ id: string }>(card ? `/api/erp/cartoes-corporativos/${card.id}` : '/api/erp/cartoes-corporativos', { method: card ? 'PUT' : 'POST', body })
      onDone(String(result.id))
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar o cartão.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-xl">
    <DialogHeader><DialogTitle>{card ? 'Editar cartão' : 'Configurar cartão'}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 sm:grid-cols-2">
      <Field label="Nome do cartão"><input className={inputClass} maxLength={80} value={nome} onChange={event => setNome(event.target.value)} placeholder="Ex.: Visa empresa" /></Field>
      <Field label="Últimos 4 dígitos (opcional)"><input className={inputClass} inputMode="numeric" maxLength={4} value={final} onChange={event => setFinal(event.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="Banco emissor" className="sm:col-span-2"><CatalogPicker type="fornecedor" label="banco emissor" value={issuer} onChange={setIssuer} /></Field>
      <Field label="Dia de fechamento"><ErpChoice label="Dia de fechamento" value={closingDay} onChange={setClosingDay} options={days} /></Field>
      <Field label="Dia de vencimento"><ErpChoice label="Dia de vencimento" value={dueDay} onChange={setDueDay} options={days} /></Field>
      <Field label="Limite (R$, opcional)"><input className={inputClass} inputMode="decimal" value={limit} onChange={event => setLimit(event.target.value)} /></Field>
      <Field label="Categoria padrão (opcional)"><CatalogPicker type="categoria" categoryType="despesa" label="categoria padrão" value={category} onChange={setCategory} placeholder={card?.categoria_padrao_id ? 'Manter a atual' : undefined} /></Field>
      {card ? <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} /> Cartão ativo</label> : null}
      <div className="sm:col-span-2"><DialogError error={error} /></div>
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar cartão" disabled={nome.trim().length < 2} />
  </DialogContent></Dialog>
}

function EntryDialog({ card, onClose, onDone }: { card: Card; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(today())
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [refund, setRefund] = useState(false)
  const [installments, setInstallments] = useState('1')
  const [category, setCategory] = useState<Option | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const value = toNumber(amount)
  async function save() {
    if (!value || value <= 0) { setError('Informe o valor.'); return }
    setSaving(true); setError(null)
    try {
      await erpJson('/api/erp/cartoes-corporativos/lancamentos', { method: 'POST', body: { cartao_id: Number(card.id), data: date, descricao: description.trim(), valor: refund ? -value : value,
        parcelas: refund ? 1 : Number(installments), ...(category ? { categoria_id: Number(category.id) } : {}) } })
      onDone()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível lançar a compra.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-w-xl">
    <DialogHeader><DialogTitle>Lançar no cartão {card.nome}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 sm:grid-cols-2">
      <Field label="Descrição" className="sm:col-span-2"><input className={inputClass} maxLength={200} value={description} onChange={event => setDescription(event.target.value)} placeholder="Ex.: Passagem aérea" /></Field>
      <Field label="Data da compra"><ErpDateField label="Data da compra" value={date} onChange={next => setDate(next || today())} /></Field>
      <Field label="Valor (R$)"><input className={inputClass} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <Field label="Parcelas"><ErpChoice label="Parcelas" value={installments} onChange={setInstallments} disabled={refund} options={Array.from({ length: 24 }, (_, index) => [String(index + 1), index ? `${index + 1}x` : 'À vista'] as [string, string])} /></Field>
      <Field label="Categoria de despesa"><CatalogPicker type="categoria" categoryType="despesa" label="categoria de despesa" value={category} onChange={setCategory} placeholder={card.categoria_padrao_id ? 'Usar a padrão do cartão' : undefined} /></Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={refund} onChange={event => setRefund(event.target.checked)} /> É um estorno/crédito na fatura</label>
      <div className="sm:col-span-2"><DialogError error={error} /></div>
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Lançar" disabled={!description.trim()} />
  </DialogContent></Dialog>
}

function CloseDialog({ card, month, total, withoutCategory, onClose, onDone }: { card: Card; month: string; total: number; withoutCategory: number; onClose: () => void; onDone: () => void }) {
  const [bank, setBank] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson('/api/erp/cartoes-corporativos/faturas', { method: 'POST', body: { cartao_id: Number(card.id), competencia: month, total_banco: toNumber(bank) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível fechar a fatura.')) }
    finally { setSaving(false) }
  }
  const bankValue = toNumber(bank)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>Fechar fatura de {monthLabel(month)}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 text-sm">
      <p>Total lançado: <strong>{currency(total)}</strong>. Será criada uma conta a pagar para {card.emissor}, vencendo no dia {card.dia_vencimento}, com o valor rateado pelas categorias das compras.</p>
      {withoutCategory ? <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">{withoutCategory} lançamento(s) sem categoria {card.categoria_padrao_id ? 'vão usar a categoria padrão do cartão.' : 'impedem o fechamento: defina a categoria padrão do cartão ou exclua e lance de novo com categoria.'}</p> : null}
      <Field label="Total da fatura no banco (opcional, para conferir)"><input className={inputClass} inputMode="decimal" value={bank} onChange={event => setBank(event.target.value)} /></Field>
      {bankValue != null && Math.abs(bankValue - total) >= 0.01 ? <p className="text-red-700">Diferença de {currency(bankValue - total)}: falta lançar algo ou há lançamento a mais.</p> : null}
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Fechar fatura" disabled={total <= 0} />
  </DialogContent></Dialog>
}

function CheckDialog({ invoice, onClose, onDone }: { invoice: Invoice; onClose: () => void; onDone: () => void }) {
  const [bank, setBank] = useState(invoice.total_banco == null ? '' : String(invoice.total_banco).replace('.', ','))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try { await erpJson(`/api/erp/cartoes-corporativos/faturas/${invoice.id}`, { method: 'PATCH', body: { total_banco: toNumber(bank) } }); onDone() }
    catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar a conferência.')) }
    finally { setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Conferir fatura de {monthLabel(invoice.competencia)}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 text-sm">
      <p>Total no ERP: <strong>{currency(invoice.total)}</strong></p>
      <Field label="Total no banco (R$)"><input className={inputClass} inputMode="decimal" value={bank} onChange={event => setBank(event.target.value)} /></Field>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar" />
  </DialogContent></Dialog>
}

type ImportPreview = { novos?: number; importados?: number; ja_importados: number; total: number; linhas?: Array<{ data: string; descricao: string; valor: number }>; ignorados: Array<{ descricao: string; valor: number; motivo: string }> }

// Importa o arquivo da fatura do banco na fatura do mês escolhido: primeiro mostra o que entra, depois grava.
// Linhas já importadas (mesmo arquivo de novo) não duplicam; o pagamento da fatura anterior fica de fora.
function ImportDialog({ card, month, onClose, onDone }: { card: Card; month: string; onClose: () => void; onDone: () => void }) {
  const [content, setContent] = useState('')
  const [fileName, setFileName] = useState('')
  const [negative, setNegative] = useState<boolean | null>(null)
  const [columns, setColumns] = useState({ coluna_data: 'data', coluna_descricao: 'descricao', coluna_valor: 'valor' })
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const format = /\.csv$/i.test(fileName) || (!/<OFX>|<STMTTRN>/i.test(content) && content.includes('\n')) ? 'csv' : 'ofx'
  const body = (simular: boolean) => ({ cartao_id: Number(card.id), competencia: month, formato: format, conteudo: content, simular,
    ...(format === 'csv' ? { mapeamento: columns } : {}), ...(negative == null ? {} : { compras_negativas: negative }) })
  async function run(simular: boolean) {
    setSaving(true); setError(null)
    try {
      const result = await erpJson<ImportPreview>('/api/erp/cartoes-corporativos/importar', { method: 'POST', body: body(simular) })
      if (simular) setPreview(result); else onDone()
    } catch (runError) { setError(errorMessage(runError, 'Não foi possível ler a fatura.')); setPreview(null) }
    finally { setSaving(false) }
  }
  async function pick(file: File | undefined) {
    if (!file) return
    setFileName(file.name); setPreview(null); setContent(await readTextFile(file))
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}><DialogContent className="max-w-2xl">
    <DialogHeader><DialogTitle>Importar fatura de {monthLabel(month)} · {card.nome}</DialogTitle></DialogHeader>
    <div className="grid gap-3 py-2 text-sm">
      <p className="text-gray-600">Baixe a fatura no site ou app do banco em OFX (ou CSV) e escolha o arquivo. Cada linha vira um lançamento nesta fatura; parcelas já vêm como estão na fatura.</p>
      <Field label="Arquivo da fatura (OFX ou CSV)"><input type="file" accept=".ofx,.csv,.txt" aria-label="Arquivo da fatura" onChange={event => void pick(event.target.files?.[0])} /></Field>
      {format === 'csv' && content ? <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Coluna da data"><input className={inputClass} value={columns.coluna_data} onChange={event => { setColumns({ ...columns, coluna_data: event.target.value }); setPreview(null) }} /></Field>
        <Field label="Coluna da descrição"><input className={inputClass} value={columns.coluna_descricao} onChange={event => { setColumns({ ...columns, coluna_descricao: event.target.value }); setPreview(null) }} /></Field>
        <Field label="Coluna do valor"><input className={inputClass} value={columns.coluna_valor} onChange={event => { setColumns({ ...columns, coluna_valor: event.target.value }); setPreview(null) }} /></Field>
      </div> : null}
      {content ? <label className="flex items-center gap-2"><input type="checkbox" checked={negative ?? format === 'ofx'} onChange={event => { setNegative(event.target.checked); setPreview(null) }} /> No arquivo, as compras vêm com valor negativo</label> : null}
      {preview ? <div className="rounded-md border border-[#e7e7e4] p-3">
        <p><strong>{preview.novos}</strong> lançamento(s) novos · {currency(preview.total)}{preview.ja_importados ? ` · ${preview.ja_importados} já importado(s)` : ''}{preview.ignorados.length ? ` · ${preview.ignorados.length} ignorado(s) (pagamento da fatura)` : ''}</p>
        <div className="mt-2 max-h-56 overflow-y-auto">{(preview.linhas ?? []).map((line, index) => <div key={index} className="flex justify-between gap-2 border-t border-[#f0f0ee] py-1">
          <span>{dateLabel(line.data)} · {line.descricao}</span><span className={`tabular-nums ${line.valor < 0 ? 'text-emerald-700' : ''}`}>{currency(line.valor)}</span></div>)}</div>
      </div> : null}
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void run(!preview)} saving={saving} label={preview ? `Importar ${preview.novos ?? 0} lançamento(s)` : 'Ver o que entra'} disabled={!content || (preview != null && !preview.novos)} />
  </DialogContent></Dialog>
}
