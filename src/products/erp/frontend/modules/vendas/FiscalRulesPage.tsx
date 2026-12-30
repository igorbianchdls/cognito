'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/products/erp/frontend/components/FormDialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useErpConfirmation } from '@/products/erp/frontend/components/ErpConfirmation'
import { ErpStatusBadge, ErpWorkspaceHeader } from '@/products/erp/frontend/components/ErpWorkspaceChrome'
import { ErpActionBar, ErpEmptyState, ErpFilterBar, ErpRowActions, ErpSearchField } from '@/products/erp/frontend/components/ErpListControls'
import { ErpChoice } from '@/products/erp/frontend/components/ErpChoice'
import { ErpTaxClassificationSelect } from '@/products/erp/frontend/components/ErpTaxClassificationSelect'
import { ErpFormGrid, ErpFormSection, ErpFormToggle, ErpFullForm } from '@/products/erp/frontend/components/ErpFullForm'
import { CatalogPicker, ErrorBanner, Field, erpJson, errorMessage, inputClass, toNumber, type Option } from './commercialUi'

type Value = string | number | boolean | null
type Rule = Record<string, Value> & { id: string; nome: string; ativo: boolean; prioridade: number; operacao: string; versao: number; produto_nome?: string | null }
type Template = { id: string; nome: string; descricao: string; regra: Record<string, Value> }
type Draft = Record<string, string | boolean> & { id?: string; versao?: string }

const TEXT = ['nome', 'operacao', 'destino', 'uf_destino', 'contribuinte', 'ncm_prefixo', 'natureza_operacao', 'cfop', 'cst_icms', 'csosn', 'codigo_beneficio_fiscal', 'ipi_cst', 'ipi_enquadramento',
  'cst_pis', 'cst_cofins', 'ibscbs_classificacao', 'informacoes_complementares'] as const
const RATES = ['aliquota_icms', 'reducao_base_icms', 'st_mva', 'st_aliquota', 'st_reducao_bc', 'aliquota_icms_uf_destino', 'fcp_uf_destino', 'ipi_aliquota', 'aliquota_pis', 'aliquota_cofins'] as const
const OPERATIONS: Option[] = [{ id: 'venda', nome: 'Venda' }, { id: 'devolucao_venda', nome: 'Devolução de venda' }, { id: 'devolucao_compra', nome: 'Devolução de compra' }]
const DESTINATIONS: Option[] = [{ id: 'mesmo_estado', nome: 'Mesmo estado' }, { id: 'outro_estado', nome: 'Outro estado' }]
const BUYERS: Option[] = [{ id: 'contribuinte', nome: 'Contribuinte do ICMS' }, { id: 'nao_contribuinte', nome: 'Não contribuinte (consumidor final)' }]
const INTERSTATE: Option[] = [{ id: '4', nome: '4% (importados)' }, { id: '7', nome: '7%' }, { id: '12', nome: '12%' }]
const pairs = (options: Option[]) => options.map(option => [option.id, option.nome] as [string, string])
const label = (options: Option[], id: unknown, fallback = 'Qualquer') => options.find(option => option.id === id)?.nome ?? fallback

function toDraft(source: Record<string, Value>, keep?: { id: string; versao: number }): Draft {
  const draft: Draft = { ativo: source.ativo !== false, difal: source.difal === true, prioridade: String(source.prioridade ?? 100), produto_id: source.produto_id ? String(source.produto_id) : '', produto_nome: String(source.produto_nome ?? ''),
    aliquota_interestadual: source.aliquota_interestadual == null ? '' : String(source.aliquota_interestadual) }
  for (const key of TEXT) draft[key] = source[key] == null ? '' : String(source[key])
  for (const key of RATES) draft[key] = source[key] == null ? '' : String(source[key]).replace('.', ',')
  if (!draft.operacao) draft.operacao = 'venda'
  if (keep) { draft.id = keep.id; draft.versao = String(keep.versao) }
  return draft
}

function conditions(rule: Rule) {
  const parts = [rule.destino ? label(DESTINATIONS, rule.destino) : '', rule.uf_destino ? `UF ${rule.uf_destino}` : '', rule.contribuinte ? label(BUYERS, rule.contribuinte) : '',
    rule.ncm_prefixo ? `NCM ${rule.ncm_prefixo}…` : '', rule.produto_nome ? `Produto: ${rule.produto_nome}` : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Todas as notas da operação'
}
function results(rule: Rule) {
  return [rule.cfop ? `CFOP ${rule.cfop}` : '', rule.csosn ? `CSOSN ${rule.csosn}` : '', rule.cst_icms ? `CST ${rule.cst_icms}` : '', rule.reducao_base_icms != null ? `Base reduzida em ${String(rule.reducao_base_icms).replace('.', ',')}%` : '', rule.st_mva != null ? `ST (MVA ${rule.st_mva}%)` : '',
    rule.difal ? 'DIFAL' : '', rule.ipi_aliquota != null ? `IPI ${rule.ipi_aliquota}%` : '', rule.aliquota_pis != null ? `PIS ${rule.aliquota_pis}%` : '',
    rule.aliquota_cofins != null ? `COFINS ${rule.aliquota_cofins}%` : '', rule.ibscbs_classificacao ? `IBS/CBS ${rule.ibscbs_classificacao}` : ''].filter(Boolean).join(' · ') || '—'
}

// Regras fiscais (cenários) da NF-e: para cada item, vale a regra mais específica da operação (produto, NCM, UF,
// destino, contribuinte) e, no empate, a de menor prioridade. Campo vazio na regra = usa o do cadastro do produto.
export function FiscalRulesPage() {
  const [records, setRecords] = useState<Rule[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [choosing, setChoosing] = useState(false)
  const confirmAction = useErpConfirmation()

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try { const result = await erpJson<{ records: Rule[]; modelos: Template[] }>('/api/erp/regras-fiscais'); setRecords(result.records); setTemplates(result.modelos) }
    catch (loadError) { setError(errorMessage(loadError, 'Não foi possível carregar as regras fiscais.')) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const visible = useMemo(() => { const term = query.trim().toLowerCase(); return term ? records.filter(rule => `${rule.nome} ${rule.cfop ?? ''} ${rule.ncm_prefixo ?? ''}`.toLowerCase().includes(term)) : records }, [records, query])

  async function remove(rule: Rule) {
    if (!(await confirmAction(`Excluir a regra "${rule.nome}"? As próximas notas voltam a usar o cadastro do produto ou outra regra.`))) return
    try { await erpJson(`/api/erp/regras-fiscais/${rule.id}`, { method: 'DELETE' }); void load() }
    catch (removeError) { setError(errorMessage(removeError, 'Não foi possível excluir a regra.')) }
  }

  return <div className="flex min-h-full min-w-0 flex-col bg-white">
    <ErpWorkspaceHeader section="Configurações" title="Regras fiscais" menuItems={[{ label: 'Atualizar dados', onSelect: () => void load() }]} />
    <ErpActionBar actions={[
      { label: 'Nova regra', primary: true, icon: <Plus className="size-4" />, onClick: () => setDraft(toDraft({})) },
      { label: 'Usar um modelo', onClick: () => setChoosing(true) },
    ]} />
    <ErpFilterBar><ErpSearchField value={query} onChange={setQuery} label="Pesquisar regras" placeholder="Buscar por nome, CFOP ou NCM" /></ErpFilterBar>
    <p className="mx-5 mt-3 text-sm text-gray-500 md:mx-8 lg:mx-10">Cada item da NF-e usa a regra mais específica da operação; o que a regra não preenche vem do cadastro do produto. Confira alíquotas de ST, DIFAL e IPI com a contabilidade.</p>
    <ErrorBanner error={error} />
    <div className="min-w-0 overflow-x-auto"><Table className="erp-workspace-table min-w-[880px] border-b border-[#e7e7e4]">
      <TableHeader><TableRow className="bg-[#fbfbfa] hover:bg-[#fbfbfa]"><TableHead className="erp-table-identity-heading">Regra</TableHead><TableHead>Operação</TableHead><TableHead>Quando vale</TableHead><TableHead>O que aplica</TableHead><TableHead className="text-right">Prioridade</TableHead><TableHead className="w-28" /></TableRow></TableHeader>
      <TableBody>
        {loading ? <TableRow><TableCell colSpan={6} className="h-28 text-center"><Loader2 className="mx-auto size-5 animate-spin" /></TableCell></TableRow>
          : visible.length === 0 ? <TableRow><TableCell colSpan={6}><ErpEmptyState title={records.length ? 'Nenhum resultado encontrado' : 'Nenhuma regra fiscal'} description={records.length ? undefined : 'Sem regras, a NF-e usa o CFOP, CST/CSOSN e alíquotas do cadastro de cada produto. Comece por um modelo.'} /></TableCell></TableRow>
          : visible.map(rule => <TableRow key={rule.id}>
            <TableCell className="font-medium">{rule.nome} {rule.ativo ? null : <ErpStatusBadge status="inativa" label="Inativa" tone="warning" />}</TableCell>
            <TableCell>{label(OPERATIONS, rule.operacao)}</TableCell>
            <TableCell className="text-sm text-gray-600">{conditions(rule)}</TableCell>
            <TableCell className="text-sm">{results(rule)}</TableCell>
            <TableCell className="text-right tabular-nums">{rule.prioridade}</TableCell>
            <TableCell className="text-right"><ErpRowActions items={[
              { label: 'Alterar', onClick: () => setDraft(toDraft(rule, { id: rule.id, versao: rule.versao })) },
              { label: 'Duplicar', onClick: () => setDraft(toDraft({ ...rule, nome: `${rule.nome} (cópia)` })) },
              { label: 'Excluir', onClick: () => void remove(rule) },
            ]} /></TableCell>
          </TableRow>)}
      </TableBody></Table></div>
    {choosing ? <Dialog open onOpenChange={value => { if (!value) setChoosing(false) }}><DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Começar por um modelo</DialogTitle></DialogHeader>
      <div className="grid gap-2 py-2">{templates.map(template => <button key={template.id} type="button" className="rounded-md border border-[#e7e7e4] p-3 text-left hover:bg-[#fbfbfa]"
        onClick={() => { setChoosing(false); setDraft(toDraft(template.regra)) }}><div className="text-sm font-medium">{template.nome}</div><div className="text-xs text-gray-500">{template.descricao}</div></button>)}</div>
      <p className="text-xs text-gray-500">O modelo só preenche o formulário: revise e salve.</p>
    </DialogContent></Dialog> : null}
    {draft ? <RuleDialog initial={draft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); void load() }} /> : null}
  </div>
}

function RuleDialog({ initial, onClose, onSaved }: { initial: Draft; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: string) => (value: string | boolean) => setDraft(current => ({ ...current, [key]: value }))
  const text = (key: string, props: { placeholder?: string; maxLength?: number; numeric?: boolean } = {}) =>
    <input className={inputClass} value={String(draft[key] ?? '')} placeholder={props.placeholder} maxLength={props.maxLength} inputMode={props.numeric ? 'numeric' : undefined} onChange={event => set(key)(event.target.value)} />
  const rate = (key: string) => <input className={inputClass} inputMode="decimal" placeholder="Do produto" value={String(draft[key] ?? '')} onChange={event => set(key)(event.target.value)} />

  async function save() {
    setSaving(true); setError(null)
    const dados: Record<string, unknown> = { ativo: draft.ativo, difal: draft.difal, prioridade: Number(draft.prioridade || 100),
      produto_id: draft.produto_id ? Number(draft.produto_id) : null, aliquota_interestadual: draft.aliquota_interestadual ? Number(draft.aliquota_interestadual) : null }
    for (const key of TEXT) dados[key] = String(draft[key] ?? '')
    for (const key of RATES) dados[key] = toNumber(String(draft[key] ?? ''))
    try {
      if (draft.id) await erpJson(`/api/erp/regras-fiscais/${draft.id}`, { method: 'PUT', body: { versao: Number(draft.versao), dados } })
      else await erpJson('/api/erp/regras-fiscais', { method: 'POST', body: dados })
      onSaved()
    } catch (saveError) { setError(errorMessage(saveError, 'Não foi possível salvar a regra.')) }
    finally { setSaving(false) }
  }

  return <ErpFullForm open onOpenChange={value => { if (!value) onClose() }} title={draft.id ? 'Alterar regra fiscal' : 'Nova regra fiscal'}
    saving={saving} error={error} enterSaves={false} onSubmit={save} saveLabel="Salvar regra" saveDisabled={String(draft.nome).trim().length < 2}>
    <ErpFormSection title="Regra" aside={<ErpFormToggle label="Regra ativa" checked={Boolean(draft.ativo)} onChange={set('ativo')} />}>
      <ErpFormGrid cols={4}>
        <Field label="Nome" className="md:col-span-3">{text('nome', { maxLength: 120 })}</Field>
        <Field label="Prioridade (menor vence no empate)">{text('prioridade', { numeric: true })}</Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="Quando vale">
      <ErpFormGrid cols={3}>
        <Field label="Operação"><ErpChoice label="Operação" value={String(draft.operacao)} onChange={set('operacao')} options={pairs(OPERATIONS)} /></Field>
        <Field label="Destino"><ErpChoice label="Destino" value={String(draft.destino)} onChange={set('destino')} options={pairs(DESTINATIONS)} emptyLabel="Qualquer" /></Field>
        <Field label="UF de destino">{text('uf_destino', { placeholder: 'Qualquer', maxLength: 2 })}</Field>
        <Field label="Comprador"><ErpChoice label="Comprador" value={String(draft.contribuinte)} onChange={set('contribuinte')} options={pairs(BUYERS)} emptyLabel="Qualquer" /></Field>
        <Field label="NCM começa com">{text('ncm_prefixo', { placeholder: 'Qualquer', maxLength: 8, numeric: true })}</Field>
        <Field label="Produto"><CatalogPicker type="produto" value={draft.produto_id ? { id: String(draft.produto_id), nome: String(draft.produto_nome || `Produto ${draft.produto_id}`) } : null}
          onChange={option => setDraft(current => ({ ...current, produto_id: option?.id ?? '', produto_nome: option?.nome ?? '' }))} placeholder="Qualquer" /></Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="ICMS">
      <ErpFormGrid cols={4}>
        <Field label="Natureza da operação" className="md:col-span-2">{text('natureza_operacao', { placeholder: 'A informada na nota', maxLength: 60 })}</Field>
        <Field label="CFOP">{text('cfop', { placeholder: 'Do produto', maxLength: 4, numeric: true })}</Field>
        <Field label="CSOSN (Simples)">{text('csosn', { placeholder: 'Do produto', maxLength: 3, numeric: true })}</Field>
        <Field label="CST do ICMS (regime normal)">{text('cst_icms', { placeholder: 'Do produto', maxLength: 2, numeric: true })}</Field>
        <Field label="Alíquota do ICMS (%)">{rate('aliquota_icms')}</Field>
        <Field label="Redução da base do ICMS (%)">{rate('reducao_base_icms')}</Field>
        <Field label="Código de benefício fiscal">{text('codigo_beneficio_fiscal', { placeholder: 'Do produto', maxLength: 10 })}</Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="ICMS-ST (substituto)">
      <ErpFormGrid cols={3}>
        <Field label="MVA (%)">{rate('st_mva')}</Field>
        <Field label="Alíquota interna (%)">{rate('st_aliquota')}</Field>
        <Field label="Redução da base (%)">{rate('st_reducao_bc')}</Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="DIFAL (consumidor final de outro estado)" aside={<ErpFormToggle label="Calcular o DIFAL" checked={Boolean(draft.difal)} onChange={set('difal')} />}>
      {draft.difal ? <ErpFormGrid cols={3}>
        <Field label="Alíquota interna do destino (%)">{rate('aliquota_icms_uf_destino')}</Field>
        <Field label="Alíquota interestadual"><ErpChoice label="Alíquota interestadual" value={String(draft.aliquota_interestadual)} onChange={set('aliquota_interestadual')} options={pairs(INTERSTATE)} emptyLabel="Escolha" /></Field>
        <Field label="FCP do destino (%)">{rate('fcp_uf_destino')}</Field>
      </ErpFormGrid> : <p className="text-[14px] text-[#5f6670]">Esta regra não calcula o DIFAL.</p>}
    </ErpFormSection>
    <ErpFormSection title="IPI (NF-e)">
      <ErpFormGrid cols={3}>
        <Field label="CST do IPI">{text('ipi_cst', { placeholder: 'Sem IPI', maxLength: 2, numeric: true })}</Field>
        <Field label="Enquadramento">{text('ipi_enquadramento', { placeholder: '999', maxLength: 3, numeric: true })}</Field>
        <Field label="Alíquota do IPI (%)">{rate('ipi_aliquota')}</Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="PIS e COFINS">
      <ErpFormGrid cols={4}>
        <Field label="CST do PIS">{text('cst_pis', { placeholder: 'Do produto', maxLength: 2, numeric: true })}</Field>
        <Field label="Alíquota do PIS (%)">{rate('aliquota_pis')}</Field>
        <Field label="CST da COFINS">{text('cst_cofins', { placeholder: 'Do produto', maxLength: 2, numeric: true })}</Field>
        <Field label="Alíquota da COFINS (%)">{rate('aliquota_cofins')}</Field>
      </ErpFormGrid>
    </ErpFormSection>
    <ErpFormSection title="Reforma tributária e observações">
      <ErpFormGrid cols={4}>
        <Field label="Classificação do IBS/CBS" className="md:col-span-full"><ErpTaxClassificationSelect documento="nfe" value={String(draft.ibscbs_classificacao)} onChange={set('ibscbs_classificacao')} emptyLabel="Do produto ou da empresa" /></Field>
        <Field label="Informações complementares" className="md:col-span-full"><textarea className={`${inputClass} h-20 py-2`} maxLength={500} value={String(draft.informacoes_complementares)} onChange={event => set('informacoes_complementares')(event.target.value)} /></Field>
      </ErpFormGrid>
    </ErpFormSection>
  </ErpFullForm>
}
