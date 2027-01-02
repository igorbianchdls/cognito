'use client'

import { useEffect, useState } from 'react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { DialogActions, DialogError, Field, NativeSelect, currency, dateLabel, erpJson, errorMessage, inputClass, type Option } from '@/products/erp/frontend/modules/vendas/commercialUi'
import { ErpRequestError } from '@/products/erp/frontend/services/erpProfessionalClient'
import { readTextFile } from '@/products/erp/frontend/services/readTextFile'

export type BankImportResult = { aviso?: string; imported?: number; ignored?: number; reused?: boolean; regras?: { lancadas: number; falhas: Array<{ motivo: string }>; para_conciliar?: Array<{ motivo: string }> } }
type Overlap = { parecidas: number; total: number; exemplos: Array<{ data: string; tipo: string; valor: number; descricao: string; gravada: string; arquivo: string | null }> }

/** Mensagens de uma importação: o que entrou e o que precisa de atenção. */
export function importMessages(result: BankImportResult) {
  const pending = result.regras?.para_conciliar ?? [], failures = result.regras?.falhas ?? []
  return {
    message: result.reused ? 'Este arquivo já tinha sido importado.' : `${result.imported || 0} transação(ões) importada(s), ${result.ignored || 0} já gravada(s) ou repetida(s).${result.regras?.lancadas ? ` ${result.regras.lancadas} lançada(s) pelas regras.` : ''}`,
    warning: [result.aviso, pending.length ? `${pending.length} linha(s) não foram lançadas pelas regras porque já existe lançamento parecido: ${pending[0].motivo}` : '',
      failures.length ? `${failures.length} linha(s) não puderam ser lançadas pelas regras: ${failures[0].motivo}` : ''].filter(Boolean).join(' ') || null,
  }
}

export const loadBankAccounts = async (): Promise<Option[]> =>
  (await erpJson<{ records: Array<{ value: string; label: string }> }>('/api/erp/operacoes/catalogos?resource=conciliacao-bancaria&source=accounts')).records.map(row => ({ id: row.value, nome: row.label }))

/** Importa o extrato (OFX ou CSV). Se a conta do arquivo não bate ou as linhas parecem já importadas, pergunta antes de gravar. */
export function BankImportDialog({ accounts: known, account, onClose, onDone }: { accounts?: Option[]; account?: string; onClose: () => void; onDone: (result: BankImportResult, accountId: string) => void }) {
  const [loaded, setLoaded] = useState<Option[]>([])
  const accounts = known ?? loaded
  const [accountId, setAccountId] = useState(account || '')
  const [file, setFile] = useState<File | null>(null)
  const [content, setContent] = useState('')
  const [skip, setSkip] = useState(0)
  const [mapping, setMapping] = useState({ coluna_data: '', coluna_descricao: '', coluna_valor: '', coluna_credito: '', coluna_debito: '', coluna_documento: '', coluna_saldo: '', formato_data: 'dd/mm/aaaa', decimal: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [otherAccount, setOtherAccount] = useState<string | null>(null)
  const [confirmAccount, setConfirmAccount] = useState(false)
  const [overlap, setOverlap] = useState<Overlap | null>(null)
  const [lookalikes, setLookalikes] = useState<'skip' | 'import'>('skip')
  const csv = Boolean(file && /\.csv$/i.test(file.name))
  const lines = csv ? content.split(/\r?\n/) : []
  const header = lines[skip] || ''
  const separator = header.includes(';') ? ';' : header.includes('\t') ? '\t' : ','
  const columns = header.split(separator).map(cell => cell.replace(/^"|"$/g, '').trim()).filter(Boolean)

  useEffect(() => {
    if (known) return
    let active = true
    loadBankAccounts().then(list => { if (active) { setLoaded(list); setAccountId(current => current || list[0]?.id || '') } }).catch(() => undefined)
    return () => { active = false }
  }, [known])

  function reset() { setError(null); setOtherAccount(null); setConfirmAccount(false); setOverlap(null); setLookalikes('skip') }
  async function choose(selected?: File) {
    setFile(selected || null); setContent(''); reset()
    if (!selected) return
    try {
      const text = await readTextFile(selected)
      setContent(text)
      // Vários bancos põem o nome da conta e o período antes do cabeçalho: começa na primeira linha que parece cabeçalho.
      const found = text.split(/\r?\n/).slice(0, 30).findIndex(line => /\bdata\b/i.test(line) && /[;,\t]/.test(line))
      setSkip(Math.max(0, found))
    } catch { setError('Não foi possível ler o arquivo.') }
  }

  async function submit() {
    if (!file || !content) return
    setSaving(true); setError(null)
    try {
      const hasMapping = Boolean(mapping.coluna_data && mapping.coluna_descricao)
      const chosen = Object.fromEntries(Object.entries(mapping).filter(([, value]) => value))
      const result = await erpJson<BankImportResult>('/api/erp/bancos/importar-ofx', { method: 'POST', body: {
        accountId: Number(accountId), fileName: file.name, content, format: csv ? 'csv' : 'ofx', ...(csv && hasMapping ? { mapping: { ...chosen, separador: separator, linhas_ignorar: skip } } : {}),
        ...(confirmAccount ? { confirmAccount: true } : {}), ...(overlap ? { lookalikes } : {}),
      } })
      onDone(result, accountId)
    } catch (importError) {
      setError(errorMessage(importError, 'Não foi possível importar o extrato.'))
      if (importError instanceof ErpRequestError && importError.code === 'BANK_ACCOUNT_MISMATCH') setOtherAccount(String((importError.details as { conta_arquivo?: string } | undefined)?.conta_arquivo || ''))
      if (importError instanceof ErpRequestError && importError.code === 'STATEMENT_OVERLAP') setOverlap(importError.details as Overlap)
    } finally { setSaving(false) }
  }

  const columnSelect = (key: keyof typeof mapping, label: string) => <Field label={label}>
    <select aria-label={label} className={inputClass} value={mapping[key]} onChange={event => setMapping(current => ({ ...current, [key]: event.target.value }))}>
      <option value="">—</option>{columns.map((column, index) => <option key={`${column}-${index}`} value={column}>{column}</option>)}
    </select></Field>

  return <Dialog open onOpenChange={value => { if (!value) onClose() }}><DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Importar extrato</DialogTitle></DialogHeader>
    <div className="grid gap-4 py-2">
      <Field label="Conta"><NativeSelect label="Conta" value={accountId} onChange={id => { setAccountId(id); reset() }} options={accounts} /></Field>
      <Field label="Arquivo (OFX ou CSV)"><input type="file" aria-label="Arquivo do extrato" accept=".ofx,.csv,text/csv,application/x-ofx" className="text-sm" onChange={event => void choose(event.target.files?.[0])} /></Field>
      {csv ? <>
        <p className="text-sm text-gray-600">Indique as colunas do CSV. O mapeamento fica salvo na conta; nas próximas importações deste banco pode deixar em branco.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Linhas antes do cabeçalho"><input aria-label="Linhas antes do cabeçalho" type="number" min={0} max={50} className={inputClass} value={skip} onChange={event => setSkip(Math.min(50, Math.max(0, Math.floor(Number(event.target.value) || 0))))} /></Field>
          <Field label="Separador decimal"><select aria-label="Separador decimal" className={inputClass} value={mapping.decimal} onChange={event => setMapping(current => ({ ...current, decimal: event.target.value }))}>
            <option value="">Automático</option><option value=",">Vírgula (1.234,56)</option><option value=".">Ponto (1,234.56)</option></select></Field>
          <p className="text-xs text-gray-500 sm:col-span-2">Cabeçalho lido: {columns.length ? columns.join(' · ') : 'nenhum. Ajuste as linhas antes do cabeçalho.'}</p>
          {columnSelect('coluna_data', 'Data')}
          {columnSelect('coluna_descricao', 'Descrição')}
          {columnSelect('coluna_valor', 'Valor (com sinal)')}
          {columnSelect('coluna_documento', 'Documento (opcional)')}
          {columnSelect('coluna_credito', 'Ou: coluna de crédito')}
          {columnSelect('coluna_debito', 'Ou: coluna de débito')}
          {columnSelect('coluna_saldo', 'Saldo (opcional)')}
          <Field label="Formato da data"><select aria-label="Formato da data" className={inputClass} value={mapping.formato_data} onChange={event => setMapping(current => ({ ...current, formato_data: event.target.value }))}>
            <option value="dd/mm/aaaa">31/12/2026</option><option value="aaaa-mm-dd">2026-12-31</option></select></Field>
        </div>
      </> : null}
      <DialogError error={error} />
      {otherAccount !== null ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmAccount} onChange={event => setConfirmAccount(event.target.checked)} />
        Conferi: o arquivo {otherAccount ? `da conta ${otherAccount} ` : ''}é desta conta mesmo.</label> : null}
      {overlap ? <div className="grid gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <ul className="grid gap-1">{overlap.exemplos.slice(0, 4).map((item, index) => <li key={index}>{dateLabel(item.data)} · {item.tipo === 'debito' ? '−' : ''}{currency(item.valor)} · {item.descricao} (já no ERP: {item.gravada})</li>)}</ul>
        <Field label="O que fazer com as linhas parecidas"><select aria-label="O que fazer com as linhas parecidas" className={inputClass} value={lookalikes} onChange={event => setLookalikes(event.target.value as 'skip')}>
          <option value="skip">Pular essas linhas e importar só as novas</option><option value="import">Importar todas: são transações diferentes</option></select></Field>
      </div> : null}
    </div>
    <DialogActions onCancel={onClose} onConfirm={() => void submit()} saving={saving} label="Importar" disabled={!file || !content || !accountId || (otherAccount !== null && !confirmAccount)} />
  </DialogContent></Dialog>
}
