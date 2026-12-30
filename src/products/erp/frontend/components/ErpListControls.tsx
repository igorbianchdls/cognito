'use client'

import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Search, Trash2, X } from 'lucide-react'

import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

/*
 * As listas do ERP, de cima para baixo (o mesmo arranjo do Conta Azul):
 *   1. ErpActionBar — os botões da tela lado a lado: o principal destacado, o segundo em azul quando há;
 *   2. ErpFilterBar — campos com rótulo em cima (Período, Pesquisar, um seletor de tipo) e o menu "Mais filtros";
 *      embaixo, na mesma caixa, "Mais filtros selecionados" em etiquetas;
 *   3. ErpKpiCards — a faixa de cartões que também filtram;
 *   4. ErpSelectionBar — "N registro(s) selecionado(s)" e as ações em lote, logo acima da tabela;
 *   5. a tabela, com ErpRowActions ("Ações ▾") em cada linha, e ErpTotalsFooter embaixo.
 */

export type ErpAction = {
  label: string
  onClick?: () => void
  /** Ação principal (verde). */
  primary?: boolean
  /** Segunda ação em destaque (azul). */
  accent?: boolean
  icon?: ReactNode
  disabled?: boolean
  /** Com opções: o botão vira "Rótulo ▾" e abre a lista. */
  items?: Array<{ label: string; onClick: () => void; disabled?: boolean }>
}

export function ErpActionBar({ actions, children }: { actions: ErpAction[]; children?: ReactNode }) {
  if (!actions.length && !children) return null
  return <div className="erp-actions">
    {actions.map(action => {
      const className = cn('erp-action', action.primary && 'erp-action-primary', action.accent && 'erp-action-accent')
      if (action.items?.length) return <DropdownMenu key={action.label}>
        <DropdownMenuTrigger asChild><button type="button" className={className} disabled={action.disabled}>{action.icon}{action.label}<ChevronDown className="size-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="start">{action.items.map(item => <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onClick}>{item.label}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
      return <button key={action.label} type="button" disabled={action.disabled} className={className} onClick={action.onClick}>{action.icon}{action.label}</button>
    })}
    {children}
  </div>
}

export type ErpMoreFilter = { id: string; label: string; options: Array<[string, string]>; multiple?: boolean }
export type ErpFilterValues = Record<string, string[]>

/**
 * Caixa dos filtros. Com `more`, mostra o menu "Mais filtros": escolher um campo cria a etiqueta dele em
 * "Mais filtros selecionados" e abre, logo abaixo, a caixa com pesquisa, as opções e "Aplicar". Fechar sem aplicar
 * desfaz a etiqueta; clicar numa etiqueta aplicada reabre a caixa; o x tira o filtro.
 */
export function ErpFilterBar({ children, more }: {
  children: ReactNode
  more?: { filters: ErpMoreFilter[]; values: ErpFilterValues; onChange: (values: ErpFilterValues) => void }
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const filters = more?.filters ?? []
  const values = more?.values ?? {}
  const active = filters.filter(filter => (values[filter.id] ?? []).length || filter.id === pendingId)
  const available = filters.filter(filter => !active.includes(filter))
  const close = () => { setOpenId(null); setPendingId(null) }
  return <div className="erp-filterbar">
    <div className="erp-filterbar-fields">
      {children}
      {filters.length ? <ErpFilterField label={'\u00a0'}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" className="erp-more" disabled={!available.length}>Mais filtros<ChevronDown className="size-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 min-w-56 overflow-y-auto">
            {available.map(filter => <DropdownMenuItem key={filter.id} onSelect={() => { setPendingId(filter.id); setTimeout(() => setOpenId(filter.id), 0) }}>{filter.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </ErpFilterField> : null}
    </div>
    {active.length ? <div className="erp-selected">
      <span className="erp-selected-label">Mais filtros selecionados</span>
      <div className="erp-active-filters-list">
        {active.map(filter => {
          const chosen = values[filter.id] ?? []
          const names = chosen.map(id => filter.options.find(([value]) => value === id)?.[1] ?? id)
          return <Popover key={filter.id} open={openId === filter.id} onOpenChange={open => { if (open) setOpenId(filter.id); else close() }}>
            <PopoverAnchor asChild>
              <span className={cn('erp-active-filter', !chosen.length && 'erp-active-filter-pending')}>
                <PopoverTrigger asChild><button type="button" className="erp-active-filter-name">{chosen.length ? `${filter.label}: ${names.join(', ')}` : filter.label}</button></PopoverTrigger>
                {chosen.length ? <button type="button" aria-label={`Tirar o filtro ${filter.label}`} onClick={() => more?.onChange({ ...values, [filter.id]: [] })}><X className="size-3.5" /></button> : null}
              </span>
            </PopoverAnchor>
            <PopoverContent align="start" className="w-72 p-0">
              <FilterOptions filter={filter} initial={chosen} onApply={list => { more?.onChange({ ...values, [filter.id]: list }); close() }} />
            </PopoverContent>
          </Popover>
        })}
        <button type="button" className="erp-selected-clear" onClick={() => { close(); more?.onChange({}) }}><Trash2 className="size-3.5" />Limpar filtros</button>
      </div>
    </div> : null}
  </div>
}

function FilterOptions({ filter, initial, onApply }: { filter: ErpMoreFilter; initial: string[]; onApply: (values: string[]) => void }) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string[]>(initial)
  const shown = useMemo(() => filter.options.filter(([, label]) => label.toLocaleLowerCase('pt-BR').includes(query.trim().toLocaleLowerCase('pt-BR'))), [filter.options, query])
  const all = filter.multiple && shown.length > 0 && shown.every(([id]) => chosen.includes(id))
  const toggle = (id: string) => setChosen(current => current.includes(id) ? current.filter(item => item !== id) : filter.multiple ? [...current, id] : [id])
  return <div className="erp-filter-options">
    {filter.options.length > 6 ? <input className="erp-filter-options-search" placeholder="Pesquisar" value={query} onChange={event => setQuery(event.target.value)} autoFocus /> : null}
    <div className="erp-filter-options-list">
      {filter.multiple ? <label className="erp-filter-option erp-filter-option-all"><input type="checkbox" checked={all} onChange={() => setChosen(all ? chosen.filter(id => !shown.some(([value]) => value === id)) : [...new Set([...chosen, ...shown.map(([id]) => id)])])} />Selecionar todas</label> : null}
      {shown.map(([id, label]) => <label key={id} className="erp-filter-option"><input type={filter.multiple ? 'checkbox' : 'radio'} name={filter.id} checked={chosen.includes(id)} onChange={() => toggle(id)} />{label}</label>)}
      {!shown.length ? <p className="px-3 py-2 text-[13px] text-[#888]">Nada encontrado.</p> : null}
    </div>
    <div className="p-2"><button type="button" className="erp-action erp-action-accent w-full justify-center" disabled={!chosen.length} onClick={() => onApply(chosen)}>Aplicar</button></div>
  </div>
}

/** "N registro(s) selecionado(s)" e as ações em lote, entre os cartões e a tabela. */
export function ErpSelectionBar({ count, children }: { count: number; children?: ReactNode }) {
  return <div className="erp-selection"><span>{count} registro(s) selecionado(s)</span>{children}</div>
}

/** Botão discreto da barra de seleção. */
export function ErpSelectionAction({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="erp-selection-action" disabled={disabled} onClick={onClick}>{children}</button>
}

/** "Ações ▾" no fim de cada linha da tabela. */
export function ErpRowActions({ items }: { items: Array<{ label: string; onClick: () => void; destructive?: boolean; disabled?: boolean } | false | null | undefined> }) {
  const list = items.filter(Boolean) as ErpMenuAction[]
  if (!list.length) return null
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><button type="button" className="erp-row-actions">Ações<ChevronDown className="size-4" /></button></DropdownMenuTrigger>
    <ErpActionMenu items={list} />
  </DropdownMenu>
}

export type ErpMenuAction = { label: string; onClick: () => void; destructive?: boolean; disabled?: boolean }

/** Opções do "Ações ▾" (da linha e do resumo da venda); o que desfaz ou cancela vai no fim, separado. */
export function ErpActionMenu({ items, side }: { items: ErpMenuAction[]; side?: 'top' | 'bottom' }) {
  const ordered = [...items.filter(item => !item.destructive), ...items.filter(item => item.destructive)]
  const first = ordered.findIndex(item => item.destructive)
  return <DropdownMenuContent align="end" side={side} className="erp-row-menu">{ordered.map((item, index) => <Fragment key={item.label}>
    {index === first && index > 0 ? <DropdownMenuSeparator /> : null}
    <DropdownMenuItem disabled={item.disabled} className={item.destructive ? 'erp-row-menu-danger' : undefined} onSelect={item.onClick}>{item.label}</DropdownMenuItem>
  </Fragment>)}</DropdownMenuContent>
}

/** Rodapé de totais da lista ("Totais do período", "Total das vendas", "Resumo dos produtos filtrados"). */
export function ErpTotalsFooter({ title, subtitle, items }: { title: string; subtitle?: string; items: Array<{ label: string; value: string }> }) {
  return <div className="erp-totals">
    <div><p className="erp-totals-title">{title}</p>{subtitle ? <p className="erp-totals-subtitle">{subtitle}</p> : null}</div>
    <div className="erp-totals-items">{items.map(item => <div key={item.label}><p>{item.label}</p><strong>{item.value}</strong></div>)}</div>
  </div>
}

/** Lista sem resultado. */
export function ErpEmptyState({ title = 'Nenhum resultado encontrado', description = 'Selecione outros filtros para refazer sua busca.' }: { title?: string; description?: string }) {
  return <div className="erp-empty"><Search className="size-8" /><p className="erp-empty-title">{title}</p><p>{description}</p></div>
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

/** Campo de escolha fixo na barra (ex.: Conta). Vazio = todas. */
export function ErpSelectField({ label, value, options, onChange, allLabel = 'Selecionar todas' }: {
  label: string; value: string; options: Array<[string, string]>; onChange: (value: string) => void; allLabel?: string
}) {
  return <ErpFilterField label={label}>
    <select className="erp-select" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{allLabel}</option>
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </select>
  </ErpFilterField>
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
