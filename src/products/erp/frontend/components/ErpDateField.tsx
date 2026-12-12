'use client'

import { useState } from 'react'
import { CalendarIcon } from 'lucide-react'
import { ptBR } from 'react-day-picker/locale'

import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// Data no padrão visual do ERP (no lugar do <input type="date">): botão com a data em dd/mm/aaaa e calendário em
// português. O valor entra e sai como AAAA-MM-DD ('' = sem data).
const toDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : undefined
const toValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export function ErpDateField({ value, onChange, label, placeholder = 'Escolha a data', disabled, clearable, className }: {
  value: string; onChange: (value: string) => void; label: string; placeholder?: string; disabled?: boolean; clearable?: boolean; className?: string
}) {
  const [open, setOpen] = useState(false)
  const selected = toDate(value)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={label} disabled={disabled}
        className={cn('flex h-10 w-full items-center justify-between gap-2 rounded-md border border-[#dfdfdc] bg-white px-3 text-left text-sm disabled:opacity-60', !selected && 'text-gray-500', className)}>
        <span>{selected ? selected.toLocaleDateString('pt-BR') : placeholder}</span>
        <CalendarIcon className="size-4 text-gray-500" />
      </button>
    </PopoverTrigger>
    <PopoverContent className="w-auto p-0" align="start">
      <Calendar mode="single" locale={ptBR} selected={selected} defaultMonth={selected} captionLayout="dropdown"
        onSelect={date => { if (date) { onChange(toValue(date)); setOpen(false) } }} />
      {clearable && value ? <button type="button" className="w-full border-t border-[#e7e7e4] py-2 text-sm text-gray-600 hover:bg-[#fbfbfa]" onClick={() => { onChange(''); setOpen(false) }}>Limpar data</button> : null}
    </PopoverContent>
  </Popover>
}
