'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

// Escolha de uma opção no padrão visual do ERP (no lugar do <select> nativo). O Radix não aceita opção com valor
// vazio, então "nenhuma" vira um valor interno e volta como ''.
const EMPTY = '__vazio__'
export function ErpChoice({ value, onChange, options, emptyLabel, label, disabled, className }: {
  value: string; onChange: (value: string) => void; options: Array<[string, string]>
  /** Texto da opção "nenhuma" (valor ''); sem ele, não há essa opção. */
  emptyLabel?: string; label: string; disabled?: boolean; className?: string
}) {
  return <Select value={value === '' ? (emptyLabel !== undefined ? EMPTY : undefined) : value} onValueChange={next => onChange(next === EMPTY ? '' : next)} disabled={disabled}>
    <SelectTrigger aria-label={label} className={cn('h-10 w-full border border-[#dfdfdc] bg-white text-sm shadow-none', className)}><SelectValue placeholder={emptyLabel ?? 'Selecione'} /></SelectTrigger>
    <SelectContent>
      {emptyLabel !== undefined ? <SelectItem value={EMPTY}>{emptyLabel}</SelectItem> : null}
      {options.map(([optionValue, optionLabel]) => <SelectItem key={optionValue} value={optionValue}>{optionLabel}</SelectItem>)}
    </SelectContent>
  </Select>
}
