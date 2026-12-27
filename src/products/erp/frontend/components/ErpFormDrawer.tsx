'use client'

// Formulário dos cadastros (clientes, fornecedores, transportadoras, produtos, serviços, categorias...) no padrão
// de mercado: tela cheia, campos agrupados por seção, "Buscar dados" no CNPJ e no CEP, rodapé com Salvar ▾.
// O nome do componente ficou do tempo em que era uma gaveta lateral.
import { useEffect, useState } from 'react'
import { Loader2, Search } from 'lucide-react'

import { ErpRegistrationRelations } from './ErpRegistrationRelations'
import { ErpAccountingSelect } from './ErpAccountingSelect'
import { ErpTaxClassificationSelect } from './ErpTaxClassificationSelect'
import { ErpFormField, ErpFormGrid, ErpFormSection, ErpFullForm, ErpMoneyInput } from './ErpFullForm'
import { parseRegistrationRelations, type RegistrationRelations } from '@/products/erp/shared/registrationContracts'
import { parseErpResponse } from '@/products/erp/frontend/services/erpProfessionalClient'
import { ProductStoreSection } from '@/products/erp/frontend/modules/cadastros/ProductStoreSection'
import type { ErpEntityConfig, ErpEntityField } from '@/products/erp/shared/types'

const COLLAPSED_SECTIONS = ['Observações', 'Pesos e dimensões', 'Outros contatos e endereços']

function FieldControl({ field, value, onChange }: { field: ErpEntityField; value: string; onChange: (value: string) => void }) {
  if (field.type === 'select') {
    return <select id={field.key} className="erp-field" value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{field.placeholder ?? 'Selecione'}</option>
      {field.options?.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  }
  if (field.type === 'checkboxes') {
    const chosen = value.split(',').filter(Boolean)
    return <div className="flex min-h-10 flex-wrap items-center gap-4">{field.options?.map(option => <label key={option.value} className="flex items-center gap-2 text-[14px]">
      <input type="checkbox" className="size-4" checked={chosen.includes(option.value)}
        onChange={event => onChange((event.target.checked ? [...chosen, option.value] : chosen.filter(item => item !== option.value)).join(','))} />{option.label}
    </label>)}</div>
  }
  if (field.type === 'number') return <ErpMoneyInput id={field.key} className="erp-field" value={value} placeholder={field.placeholder} onValue={onChange} />
  if (field.type === 'textarea') return <textarea id={field.key} className="erp-field" value={value} placeholder={field.placeholder} onChange={event => onChange(event.target.value)} />
  return <input id={field.key} className="erp-field" value={value} type={field.type} placeholder={field.placeholder} onChange={event => onChange(event.target.value)} />
}

export function ErpFormDrawer({ config, open, onOpenChange, onSubmit, initialValues, fieldOptions }: {
  config: ErpEntityConfig
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (values: Record<string, unknown>) => Promise<void>
  initialValues?: Record<string, unknown> | null
  fieldOptions?: Record<string, Array<{ value: string; label: string }>>
}) {
  const hasRelations = ['clientes', 'fornecedores', 'vendedores', 'transportadoras'].includes(config.id)
  const [relations, setRelations] = useState<RegistrationRelations>({ contatos: [], enderecos: [] })
  const [values, setValues] = useState<Record<string, string>>({})
  const [relationsReady, setRelationsReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lookup, setLookup] = useState<'cnpj' | 'cep' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const defaults = (): Record<string, string> => ({
    ...(config.id === 'produtos' ? { unidade_medida: 'UN' } : {}),
    ...(config.id === 'contas-financeiras' ? { status: 'ativo', padrao: 'nao', saldo_inicial: '0', data_saldo_inicial: new Date().toLocaleDateString('en-CA') } : {}),
    ...(config.fields.some(field => field.key === 'status') ? { status: 'ativo' } : {}),
    ...(hasRelations && config.id !== 'vendedores' ? { tipo: 'PJ', papeis: ({ clientes: 'cliente', fornecedores: 'fornecedor', transportadoras: 'transportadora' } as Record<string, string>)[config.id] ?? '' } : {}),
  })
  function reset(source?: Record<string, unknown> | null) {
    setError(null); setNotice(null)
    setRelationsReady(!hasRelations)
    if (hasRelations) {
      try {
        const clean = (raw: unknown) => JSON.parse(String(raw || '[]')).map((row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === null ? '' : value])))
        setRelations(parseRegistrationRelations({ contatos: clean(source?.contatos_json), enderecos: clean(source?.enderecos_json) }))
        setRelationsReady(true)
      } catch { setError('Não foi possível ler os contatos e endereços. Reabra o cadastro.'); return }
    }
    setValues(Object.fromEntries(Object.entries({ ...defaults(), ...source }).map(([key, value]) => [key, value == null ? '' : String(value)])))
    setSaving(false)
  }
  useEffect(() => { if (open) reset(initialValues) }, [open, initialValues]) // eslint-disable-line react-hooks/exhaustive-deps
  // Produto novo: "Permitir estoque negativo" começa com o padrão de Configurações › Estoque.
  useEffect(() => {
    if (!open || initialValues || config.id !== 'produtos') return
    let alive = true
    fetch('/api/erp/configuracoes', { cache: 'no-store' }).then(res => res.ok ? res.json() : null).then(json => {
      if (!alive || !json?.config) return
      setValues(current => current.permite_estoque_negativo ? current : { ...current, permite_estoque_negativo: json.config.estoque_negativo_padrao ? 'sim' : 'nao' })
    }).catch(() => {})
    return () => { alive = false }
  }, [open, initialValues, config.id])

  const set = (key: string, value: string) => setValues(current => ({ ...current, [key]: value }))
  const visible = (field: ErpEntityField) => !field.showWhen || field.showWhen.values.includes(values[field.showWhen.key] ?? '')

  async function runLookup(kind: 'cnpj' | 'cep') {
    const numero = String(values[kind === 'cnpj' ? 'documento' : 'cep'] || '')
    setLookup(kind); setError(null); setNotice(null)
    try {
      const data = await parseErpResponse<Record<string, string>>(await fetch(`/api/erp/consultas?tipo=${kind}&numero=${encodeURIComponent(numero)}`, { cache: 'no-store' }))
      // Preenche só o que veio e ainda está vazio (no CNPJ, nome e endereço são substituídos).
      setValues(current => {
        const next = { ...current }
        for (const [key, value] of Object.entries(data)) if (value && key !== 'situacao' && (kind === 'cnpj' || !next[key] || ['logradouro', 'bairro', 'cidade', 'uf'].includes(key))) next[key] = value
        return next
      })
      if (data.situacao && data.situacao.toUpperCase() !== 'ATIVA') setNotice(`Situação na Receita: ${data.situacao}.`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível consultar.') }
    finally { setLookup(null) }
  }

  async function submit(again: boolean) {
    if (saving || (hasRelations && !relationsReady)) return
    const missing = config.fields.find(field => visible(field) && field.required && !String(values[field.key] || '').trim())
    if (missing) { setError(`${missing.label} é obrigatório.`); return }
    setSaving(true); setError(null)
    try {
      const payload = Object.fromEntries(config.fields.filter(visible).map(field => [field.key, values[field.key] ?? '']))
      await onSubmit(hasRelations ? { ...payload, ...parseRegistrationRelations(relations) } : payload)
      if (again && !initialValues) { reset(null); return }
      onOpenChange(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Não foi possível salvar.')
    } finally { setSaving(false) }
  }

  // Seções na ordem em que aparecem nos campos.
  const sections: Array<[string, ErpEntityField[]]> = []
  for (const field of config.fields) {
    if (!visible(field)) continue
    const name = field.section || 'Dados gerais'
    const found = sections.find(([title]) => title === name)
    if (found) found[1].push(field); else sections.push([name, [field]])
  }
  const isPerson = hasRelations && config.id !== 'vendedores'
  const choose = !initialValues && config.chooseFirst ? config.chooseFirst : null
  const chooseField = choose ? config.fields.find(field => field.key === choose.field) : null
  if (choose && chooseField && !values[choose.field]) {
    return <ErpFullForm open={open} onOpenChange={onOpenChange} title={config.primaryActionLabel} onSubmit={() => undefined} saveDisabled saveLabel="Continuar">
      <ErpFormSection title={choose.title}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{chooseField.options?.map(option => <button key={option.value} type="button"
          className="rounded-md border border-[#d8dde4] bg-white p-4 text-left hover:border-[#245ea6] hover:bg-[#f5f8fc]" onClick={() => set(choose.field, option.value)}>
          <span className="block text-[15px] font-semibold text-[#1f2328]">{option.label}</span>
          {choose.descriptions?.[option.value] ? <span className="mt-1 block text-[13px] text-[#5b6470]">{choose.descriptions[option.value]}</span> : null}
        </button>)}</div>
      </ErpFormSection>
    </ErpFullForm>
  }

  return <ErpFullForm open={open} onOpenChange={onOpenChange} title={initialValues ? `Editar ${config.singularLabel}` : config.primaryActionLabel}
    saving={saving} error={error} onSubmit={() => submit(false)} saveLabel={initialValues ? 'Salvar alterações' : 'Salvar'} saveDisabled={hasRelations && !relationsReady}
    saveMenu={initialValues ? [] : [{ label: 'Salvar e criar outro', onSelect: () => void submit(true) }]}>
    {choose && chooseField ? <div className="text-[14px]"><button type="button" className="text-[#245ea6] hover:underline" onClick={() => set(choose.field, '')}>← Trocar tipo de conta</button></div> : null}
    {notice ? <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-[14px] text-amber-900">{notice}</div> : null}
    {sections.map(([title, fields]) => <ErpFormSection key={title} title={title} collapsible={COLLAPSED_SECTIONS.includes(title)} defaultOpen={!COLLAPSED_SECTIONS.includes(title) || fields.some(field => values[field.key])}>
      <ErpFormGrid cols={4}>{fields.map(field => {
        const control = field.key === 'conta_contabil_id' || (config.id === 'contas-contabeis' && field.key === 'conta_pai_id')
          ? <ErpAccountingSelect value={values[field.key] || ''} selectedLabel={String(initialValues?.[field.key === 'conta_pai_id' ? 'conta_pai_label' : 'conta_contabil_label'] || '')}
              kind={field.key === 'conta_pai_id' ? 'sintetica' : 'analitica'} exclude={field.key === 'conta_pai_id' && initialValues?.id ? String(initialValues.id) : undefined}
              classification={field.key === 'conta_pai_id' ? values.classificacao || undefined : undefined} onChange={value => set(field.key, value)} />
          : field.key === 'ibscbs_classificacao'
          ? <ErpTaxClassificationSelect id={field.key} value={values[field.key] || ''} documento={config.id === 'servicos' ? 'nfse' : 'nfe'} onChange={value => set(field.key, value)} />
          : <FieldControl field={{ ...field, options: fieldOptions?.[field.key] || field.options }} value={values[field.key] || ''} onChange={value => set(field.key, value)} />
        // "Buscar dados": CNPJ (pessoa jurídica) e CEP preenchem o cadastro pela consulta pública.
        const lookupKind = isPerson && field.key === 'documento' && values.tipo === 'PJ' ? 'cnpj' : isPerson && field.key === 'cep' ? 'cep' : null
        return <ErpFormField key={field.key} htmlFor={field.key} label={field.key === 'documento' && isPerson ? (values.tipo === 'PF' ? 'CPF' : values.tipo === 'Estrangeira' ? 'Documento estrangeiro' : 'CNPJ') : field.label}
          required={field.required} help={field.help} hint={field.hint} span={field.span ?? (field.type === 'textarea' || field.type === 'checkboxes' ? 2 : 1)}>
          {lookupKind ? <div className="flex gap-2">{control}
            <button type="button" className="erp-fullform-cancel inline-flex shrink-0 items-center gap-1.5 px-3" disabled={lookup !== null} onClick={() => void runLookup(lookupKind)}>
              {lookup === lookupKind ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}Buscar dados</button>
          </div> : control}
        </ErpFormField>
      })}</ErpFormGrid>
    </ErpFormSection>)}
    {hasRelations ? <ErpFormSection title="Outros contatos e endereços" collapsible defaultOpen={(relations.contatos?.length ?? 0) + (relations.enderecos?.length ?? 0) > 0}>
      <ErpRegistrationRelations value={relations} onChange={setRelations} disabled={saving} />
    </ErpFormSection> : null}
    {config.id === 'produtos' ? initialValues?.id ? <ProductStoreSection id={String(initialValues.id)} formato={String(initialValues.formato || 'simples')} />
      : <p className="text-[13px] text-[#5f6670]">Fotos e variações (cor, tamanho) ficam disponíveis depois de salvar o produto.</p> : null}
    {saving ? <span className="sr-only">Salvando</span> : null}
  </ErpFullForm>
}
