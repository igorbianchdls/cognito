'use client'

import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Search, Trash2, X } from 'lucide-react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/*
 * A parte de cima das listas do ERP, de cima para baixo:
 *   1. ErpActionBar — os botões da tela lado a lado (o principal destacado);
 *   2. ErpFilterBar — campos com rótulo em cima: Período, Pesquisar, um seletor de tipo e "Mais filtros";
 *   3. ErpSelectedFilters — "Mais filtros selecionados" em etiquetas, com "Limpar filtros".
 * Depois vêm os cartões (ErpKpiCards) e a tabela.
 */

export type ErpAction = { label: string; onClick: () => void; primary?: boolean; icon?: ReactNode; disabled?: boolean }

export function ErpActionBar({ actions, children }: { actions: ErpAction[]; children?: ReactNode }) {
  if (!actions.length && !children) return null
  return <div className="erp-actions">
    {actions.map(action => <button key={action.label} type="button" disabled={action.disabled}
      className={cn('erp-action', action.primary && 'erp-action-primary')} onClick={action.onClick}>{action.icon}{action.label}</button>)}
    {children}
  </div>
}

export function ErpFilterBar({ children }: { children: ReactNode }) {
  return <div className="erp-filterbar">{children}</div>
}

export function ErpFilterField({ label, children, grow }: { label: string; children: ReactNode; grow?: boolean }) {
  return <div className={cn('erp-filterfield', grow && 'erp-filterfield-grow')}><span className="erp-filterfield-label">{label}</span>{children}</div>
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Período por mês: ‹ mês › e, clicando no mês, a escolha de qualquer mês do ano. */
export function ErpMonthField({ month, onChange, label = 'Período' }: { month: Date; onChange: (month: Date) => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(month.getFullYear())
  const text = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(month).replace(/^./, c => c.toLocaleUpperCase('pt-BR'))
  const shift = (n: number) => onChange(new Date(month.getFullYear(), month.getMonth() + n, 1))
  return <ErpFilterField label={label}>
    <div className="erp-period">
      <button type="button" className="erp-period-arrow" aria-label="Mês anterior" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></button>
      <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setYear(month.getFullYear()) }}>
        <PopoverTrigger asChild><button type="button" className="erp-period-month" aria-label="Escolher o mês">{text}<ChevronDown className="size-4" /></button></PopoverTrigger>
        <PopoverContent align="center" className="w-64 p-3">
          <div className="mb-2 flex items-center justify-between text-[14px] font-medium">
            <button type="button" className="erp-period-arrow" aria-label="Ano anterior" onClick={() => setYear(y => y - 1)}><ChevronLeft className="size-4" /></button>
            {year}
            <button type="button" className="erp-period-arrow" aria-label="Próximo ano" onClick={() => setYear(y => y + 1)}><ChevronRight className="size-4" /></button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {MONTHS.map((name, index) => {
              const on = year === month.getFullYear() && index === month.getMonth()
              return <button key={name} type="button" className={cn('erp-period-pick', on && 'erp-period-pick-on')} onClick={() => { onChange(new Date(year, index, 1)); setOpen(false) }}>{name}</button>
            })}
          </div>
        </PopoverContent>
      </Popover>
      <button type="button" className="erp-period-arrow" aria-label="Próximo mês" onClick={() => shift(1)}><ChevronRight className="size-4" /></button>
    </div>
  </ErpFilterField>
}

export function ErpSearchField({ value, onChange, label = 'Pesquisar no período selecionado', placeholder = 'Pesquisar' }: {
  value: string; onChange: (value: string) => void; label?: string; placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) { setSeen(value); setDraft(value) }
  return <ErpFilterField label={label} grow>
    <form className="erp-search" role="search" onSubmit={event => { event.preventDefault(); onChange(draft.trim()) }}>
      <input aria-label={label} value={draft} placeholder={placeholder} onChange={event => { setDraft(event.target.value); if (!event.target.value) onChange('') }} />
      <button type="submit" aria-label="Pesquisar"><Search className="size-4" /></button>
    </form>
  </ErpFilterField>
}

/** Botões grudados para escolher um tipo (ex.: Todos | Vendas | Orçamentos). É um filtro da mesma lista, não troca de tela. */
export function ErpSegmentedField<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void
}) {
  return <ErpFilterField label={label}>
    <div className="erp-segmented" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => <button key={id || 'todos'} type="button" role="radio" aria-checked={id === value}
        className={cn('erp-segment', id === value && 'erp-segment-on')} onClick={() => onChange(id)}>{text}</button>)}
    </div>
  </ErpFilterField>
}

export type ErpMoreFilter = { id: string; label: string; options: Array<[string, string]>; multiple?: boolean }
export type ErpFilterValues = Record<string, string[]>

/** "Mais filtros": um painel com os filtros menos usados; valem ao clicar em Aplicar. */
export function ErpMoreFilters({ filters, values, onApply }: { filters: ErpMoreFilter[]; values: ErpFilterValues; onApply: (values: ErpFilterValues) => void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<ErpFilterValues>(values)
  const count = Object.values(values).filter(list => list.length).length
  const toggle = (filter: ErpMoreFilter, option: string) => setDraft(current => {
    const list = current[filter.id] ?? []
    const next = list.includes(option) ? list.filter(item => item !== option) : filter.multiple ? [...list, option] : [option]
    return { ...current, [filter.id]: next }
  })
  return <ErpFilterField label={' '}>
    <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setDraft(values) }}>
      <PopoverTrigger asChild><button type="button" className={cn('erp-more', count > 0 && 'erp-more-on')}>Mais filtros{count ? ` (${count})` : ''}<ChevronDown className="size-4" /></button></PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,420px)] p-0">
        <div className="max-h-[60vh] overflow-y-auto p-4">
          {filters.map(filter => <fieldset key={filter.id} className="erp-more-group">
            <legend>{filter.label}</legend>
            <div className="flex flex-wrap gap-1.5">
              {filter.options.map(([id, text]) => {
                const on = (draft[filter.id] ?? []).includes(id)
                return <button key={id} type="button" aria-pressed={on} className={cn('erp-more-option', on && 'erp-more-option-on')} onClick={() => toggle(filter, id)}>{text}</button>
              })}
            </div>
          </fieldset>)}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[#eeeeec] px-4 py-3">
          <button type="button" className="erp-active-filters-clear" onClick={() => setDraft({})}>Limpar</button>
          <button type="button" className="erp-action erp-action-primary" onClick={() => { onApply(draft); setOpen(false) }}>Aplicar</button>
        </div>
      </PopoverContent>
    </Popover>
  </ErpFilterField>
}

/** "Mais filtros selecionados": uma etiqueta por filtro ("Campo: valores") com x, e "Limpar filtros". */
export function ErpSelectedFilters({ filters, values, onChange }: { filters: ErpMoreFilter[]; values: ErpFilterValues; onChange: (values: ErpFilterValues) => void }) {
  const active = filters.filter(filter => (values[filter.id] ?? []).length)
  if (!active.length) return null
  return <div className="erp-selected">
    <span className="erp-selected-label">Mais filtros selecionados</span>
    <div className="erp-active-filters-list">
      {active.map(filter => {
        const names = (values[filter.id] ?? []).map(id => filter.options.find(([value]) => value === id)?.[1] ?? id)
        return <span key={filter.id} className="erp-active-filter">{filter.label}: {names.join(', ')}
          <button type="button" aria-label={`Tirar o filtro ${filter.label}`} onClick={() => onChange({ ...values, [filter.id]: [] })}><X className="size-3.5" /></button></span>
      })}
      <button type="button" className="erp-selected-clear" onClick={() => onChange({})}><Trash2 className="size-3.5" />Limpar filtros</button>
    </div>
  </div>
}

/** Põe os filtros escolhidos nos parâmetros da lista (`filter.<id>=a,b`). */
export function appendFilterParams(params: URLSearchParams, values: ErpFilterValues) {
  for (const [id, list] of Object.entries(values)) if (list.length) params.set(`filter.${id}`, list.join(','))
}

export function monthBounds(month: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0)
  return { start: `${month.getFullYear()}-${pad(month.getMonth() + 1)}-01`, end: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}` }
}
