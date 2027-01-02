'use client'

import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'

import { useCallback, useEffect, useState } from 'react'
import { FileUp, Loader2, Plus, Scale, Trash2, Wand2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { BankImportDialog, importMessages, loadBankAccounts, type BankImportResult } from './BankImportDialog'
import {
  CatalogPicker, DialogActions, DialogError, Field, NativeSelect, currency, dateLabel, erpJson, errorMessage, inputClass, type Option,
} from '@/products/erp/frontend/modules/vendas/commercialUi'

// Ferramentas da conciliação (Fase 2C): importar extrato OFX ou CSV (com mapeamento de colunas salvo por conta),
// conferir saldo extrato × ERP e regras que lançam tarifas, IOF e rendimentos automaticamente.
type Balance = { conta: string; data_extrato: string | null; saldo_extrato: number | null; saldo_erp: number | null; diferenca: number | null; pendentes: number; conciliado_ate: string | null }
type Rule = { id: string; nome: string; conta: string | null; descricao_contem: string; tipo_transacao: 'credito' | 'debito'; categoria: string; entidade: string; ativo: boolean }
type BankImport = { id: string; arquivo: string; periodo_inicio: string | null; periodo_fim: string | null; criado_em: string; linhas: number; conciliadas: number; desfeita_em: string | null }

export function BankStatementTools({ onChanged, refreshRevision = 0 }: { onChanged: () => Promise<void>; refreshRevision?: number }) {
  const confirmAction = useErpConfirmation()

  const [accounts, setAccounts] = useState<Option[]>([])
  const [account, setAccount] = useState('')
  const [balance, setBalance] = useState<Balance | null>(null)
  const [rules, setRules] = useState<Rule[]>([])
  const [imports, setImports] = useState<BankImport[]>([])
  const [importing, setImporting] = useState(false)
  const [ruleOpen, setRuleOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadRules = useCallback(async () => {
    try { setRules((await erpJson<{ records: Rule[] }>('/api/erp/conciliacao/lancamentos')).records) } catch { setRules([]) }
  }, [])
  useEffect(() => {
    loadBankAccounts()
      .then(list => { setAccounts(list); if (list[0]) setAccount(current => current || list[0].id) })
      .catch(() => setAccounts([]))
    void loadRules()
  }, [loadRules])
  useEffect(() => {
    if (!account) return
    let active = true
    erpJson<Balance>(`/api/erp/conciliacao/lancamentos?saldo_conta=${account}`).then(body => { if (active) setBalance(body) }).catch(() => { if (active) setBalance(null) })
    erpJson<{ records: BankImport[] }>(`/api/erp/bancos/importacoes?conta=${account}`).then(body => { if (active) setImports(body.records) }).catch(() => { if (active) setImports([]) })
    return () => { active = false }
  }, [account, message, refreshRevision])

  async function applyRules() {
    setBusy(true); setError(null); setWarning(null)
    try {
      const result = await erpJson<NonNullable<BankImportResult['regras']>>(`/api/erp/conciliacao/lancamentos?aplicar=1${account ? `&conta=${account}` : ''}`, { method: 'POST', body: {} })
      setMessage(`${result.lancadas} transação(ões) lançada(s) pelas regras.${result.falhas.length ? ` ${result.falhas.length} não puderam ser lançadas: ${result.falhas[0].motivo}` : ''}`)
      const pending = result.para_conciliar ?? []
      if (pending.length) setWarning(`${pending.length} linha(s) esperam conciliação, porque já existe lançamento parecido: ${pending[0].motivo}`)
      await onChanged()
    } catch (applyError) { setError(errorMessage(applyError, 'Não foi possível aplicar as regras.')) }
    finally { setBusy(false) }
  }
  async function undoImport(item: BankImport) {
    const removable = item.linhas - item.conciliadas
    if (!(await confirmAction({ title: 'Desfazer importação', description: `Tirar ${removable} linha(s) do arquivo ${item.arquivo}?${item.conciliadas ? ` As ${item.conciliadas} já conciliadas ficam.` : ''} O arquivo poderá ser importado de novo.`, confirmLabel: 'Desfazer' }))) return
    setBusy(true); setError(null)
    try {
      const result = await erpJson<{ removidas: number; aviso?: string }>(`/api/erp/bancos/importacoes/${item.id}/desfazer`, { method: 'POST', body: {} })
      setMessage(`Importação de ${item.arquivo} desfeita: ${result.removidas} linha(s) retirada(s).`); setWarning(result.aviso || null)
      await onChanged()
    } catch (undoError) { setError(errorMessage(undoError, 'Não foi possível desfazer a importação.')) }
    finally { setBusy(false) }
  }
  async function removeRule(rule: Rule) {
    if (!(await confirmAction(`Excluir a regra "${rule.nome}"?`))) return
    try { await erpJson(`/api/erp/conciliacao/lancamentos?id=${rule.id}`, { method: 'DELETE' }); await loadRules() }
    catch (removeError) { setError(errorMessage(removeError, 'Não foi possível excluir a regra.')) }
  }

  return <section className="grid gap-4 border-t pt-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold">Extrato e saldo</h2>
        <p className="mt-1 text-sm text-gray-600">Importe o extrato (OFX ou CSV), confira o saldo do banco com o do ERP e deixe tarifas e rendimentos com lançamento automático.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Conta" className="min-w-52"><NativeSelect label="Conta" value={account} onChange={setAccount} options={accounts} /></Field>
        <Button variant="outline" onClick={() => setImporting(true)}><FileUp className="size-4" />Importar extrato</Button>
      </div>
    </div>
    {message ? <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{message}</div> : null}
    {warning ? <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{warning}</div> : null}
    {error ? <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}
    {balance ? <div className="grid gap-px overflow-hidden rounded-md border bg-gray-200 sm:grid-cols-4">
      <Metric label={`Saldo no extrato${balance.data_extrato ? ` (${dateLabel(balance.data_extrato)})` : ''}`} value={balance.saldo_extrato == null ? 'Sem saldo importado' : currency(balance.saldo_extrato)} />
      <Metric label="Saldo no ERP na mesma data" value={balance.saldo_erp == null ? '—' : currency(balance.saldo_erp)} />
      <Metric label="Diferença" value={balance.diferenca == null ? '—' : currency(balance.diferenca)} tone={balance.diferenca ? 'warning' : 'ok'} icon />
      <Metric label="Pendentes / conciliado até" value={`${balance.pendentes} · ${balance.conciliado_ate ? dateLabel(balance.conciliado_ate) : '—'}`} />
    </div> : null}

    <ImportHistory items={imports} busy={busy} onUndo={item => void undoImport(item)} />
    <div className="rounded-md border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <p className="text-sm font-medium">Regras de lançamento automático</p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={busy || !rules.length} onClick={() => void applyRules()}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Wand2 className="size-4" />}Aplicar às pendentes</Button>
          <Button size="sm" variant="outline" onClick={() => setRuleOpen(true)}><Plus className="size-4" />Nova regra</Button>
        </div>
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Quando a descrição contém</TableHead><TableHead>Tipo</TableHead><TableHead>Lança em</TableHead><TableHead>Cliente/fornecedor</TableHead><TableHead>Conta</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
        <TableBody>{rules.length === 0 ? <TableRow><TableCell colSpan={6} className="h-14 text-center text-sm text-gray-500">Nenhuma regra. Exemplo: &quot;TARIFA&quot; (débito) → categoria Tarifas bancárias, fornecedor o banco.</TableCell></TableRow>
          : rules.map(rule => <TableRow key={rule.id}>
            <TableCell className="font-medium">&quot;{rule.descricao_contem}&quot;</TableCell><TableCell>{rule.tipo_transacao === 'debito' ? 'Débito (despesa)' : 'Crédito (receita)'}</TableCell>
            <TableCell>{rule.categoria}</TableCell><TableCell>{rule.entidade}</TableCell><TableCell>{rule.conta || 'Todas'}</TableCell>
            <TableCell><Button size="icon" variant="ghost" title="Excluir" onClick={() => void removeRule(rule)}><Trash2 className="size-4" /></Button></TableCell>
          </TableRow>)}</TableBody>
      </Table>
    </div>
    {importing ? <BankImportDialog accounts={accounts} account={account} onClose={() => setImporting(false)} onDone={(result, importedAccount) => {
      const { message: done, warning: attention } = importMessages(result)
      setImporting(false); setAccount(importedAccount); setMessage(done); setWarning(attention); setError(null)
      void onChanged()
    }} /> : null}
    {ruleOpen ? <RuleDialog accounts={accounts} onClose={() => setRuleOpen(false)} onSaved={() => { setRuleOpen(false); void loadRules() }} /> : null}
  </section>
}

function Metric({ label, value, tone, icon }: { label: string; value: string; tone?: 'ok' | 'warning'; icon?: boolean }) {
  return <div className={`bg-white p-3 ${tone === 'warning' ? 'text-amber-800' : ''}`}><p className="text-xs text-gray-500">{label}</p>
    <p className="mt-1 flex items-center gap-1 text-sm font-semibold">{icon ? <Scale className="size-4" /> : null}{value}</p></div>
}

/** Arquivos importados na conta. Desfazer tira as linhas ainda não conciliadas e libera o arquivo para importar de novo. */
function ImportHistory({ items, busy, onUndo }: { items: BankImport[]; busy: boolean; onUndo: (item: BankImport) => void }) {
  return <details className="rounded-md border">
    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Arquivos importados ({items.length})</summary>
    <div className="overflow-x-auto border-t"><Table>
      <TableHeader><TableRow><TableHead>Arquivo</TableHead><TableHead>Período</TableHead><TableHead>Importado em</TableHead><TableHead>Linhas</TableHead><TableHead>Conciliadas</TableHead><TableHead className="w-24" /></TableRow></TableHeader>
      <TableBody>{items.length === 0 ? <TableRow><TableCell colSpan={6} className="h-14 text-center text-sm text-gray-500">Nenhum extrato importado nesta conta.</TableCell></TableRow>
        : items.map(item => <TableRow key={item.id}>
          <TableCell className="font-medium">{item.arquivo}</TableCell><TableCell>{item.periodo_inicio ? `${dateLabel(item.periodo_inicio)} a ${dateLabel(item.periodo_fim || item.periodo_inicio)}` : '—'}</TableCell>
          <TableCell>{dateLabel(item.criado_em)}</TableCell><TableCell>{item.linhas}</TableCell><TableCell>{item.conciliadas}</TableCell>
          <TableCell className="text-right">{item.linhas > item.conciliadas ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onUndo(item)}>Desfazer</Button>
            : item.desfeita_em ? <span className="text-xs text-gray-500">Desfeita</span> : null}</TableCell>
        </TableRow>)}</TableBody>
    </Table></div>
  </details>
}

function RuleDialog({ accounts, onClose, onSaved }: { accounts: Option[]; onClose: () => void; onSaved: () => void }) {
  const [values, setValues] = useState({ descricao_contem: '', tipo_transacao: 'debito' as 'debito' | 'credito', conta_financeira_id: '' })
  const [category, setCategory] = useState<Option | null>(null)
  const [entity, setEntity] = useState<Option | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setSaving(true); setError(null)
    try {
      await erpJson('/api/erp/conciliacao/lancamentos', { method: 'POST', body: { values: {
        descricao_contem: values.descricao_contem, tipo_transacao: values.tipo_transacao, categoria_id: Number(category?.id), entidade_id: Number(entity?.id),
        conta_financeira_id: values.conta_financeira_id ? Number(values.conta_financeira_id) : null,
      } } })
      onSaved()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar a regra.')) }
    finally { setSaving(false) }
  }
  const debit = values.tipo_transacao === 'debito'
  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-w-xl">
    <DialogHeader><DialogTitle>Nova regra de lançamento</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <Field label="Quando a descrição do extrato contém"><input className={inputClass} placeholder="Ex.: TARIFA, IOF, RENDIMENTO" value={values.descricao_contem} onChange={event => setValues(current => ({ ...current, descricao_contem: event.target.value }))} /></Field>
      <Field label="Tipo"><select aria-label="Tipo" className={inputClass} value={values.tipo_transacao} onChange={event => { setValues(current => ({ ...current, tipo_transacao: event.target.value as 'debito' })); setCategory(null); setEntity(null) }}>
        <option value="debito">Débito → despesa paga</option><option value="credito">Crédito → receita recebida</option></select></Field>
      <Field label={debit ? 'Categoria de despesa' : 'Categoria de receita'}><CatalogPicker key={values.tipo_transacao} type="categoria" categoryType={debit ? 'despesa' : 'receita'} label="categoria" value={category} onChange={setCategory} /></Field>
      <Field label={debit ? 'Fornecedor (ex.: o banco)' : 'Cliente (ex.: o banco)'}><CatalogPicker key={`e-${values.tipo_transacao}`} type={debit ? 'fornecedor' : 'cliente'} label="cadastro" value={entity} onChange={setEntity} /></Field>
      <Field label="Conta (opcional)"><NativeSelect label="Conta" value={values.conta_financeira_id} onChange={id => setValues(current => ({ ...current, conta_financeira_id: id }))} options={accounts} placeholder="Todas as contas" /></Field>
      <DialogError error={error} />
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void save()} saving={saving} label="Salvar regra" disabled={values.descricao_contem.trim().length < 3 || !category || !entity} />
  </DialogContent></Dialog>
}
