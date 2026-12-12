'use client'

// Seletor da classificação tributária do IBS/CBS (cClassTrib) com busca na tabela oficial. Mostra só as classificações
// aceitas no documento (NF-e/NFC-e para produto, NFS-e para serviço); o CST são os 3 primeiros dígitos.
import { useDeferredValue, useMemo, useState } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { findIbsCbsClassification, IBSCBS_CLASSIFICATIONS, IBSCBS_CSTS } from '@/products/erp/shared/ibsCbs'

const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const cstName = new Map(IBSCBS_CSTS.map(item => [item.cst, item.nome]))

export function ErpTaxClassificationSelect({ id, value, documento, emptyLabel = 'Usar a padrão', onChange }: {
  id?: string; value: string; documento: 'nfe' | 'nfse' | 'ambos'; emptyLabel?: string; onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState('')
  const search = normalize(useDeferredValue(query).trim())
  const options = useMemo(() => IBSCBS_CLASSIFICATIONS.filter(item => documento === 'ambos' ? item.nfe || item.nfse : item[documento])
    .filter(item => !search || item.codigo.startsWith(search.replace(/\D/g, '') || '#') || normalize(item.nome).includes(search) || normalize(cstName.get(item.cst) || '').includes(search))
    .slice(0, 60), [documento, search])
  const chosen = findIbsCbsClassification(value)
  const label = chosen ? `${chosen.codigo} · ${chosen.nome}` : value ? `${value} (fora da tabela oficial)` : emptyLabel
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setQuery('') }}>
    <PopoverTrigger asChild><Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
      <span className="truncate">{label}</span><ChevronsUpDown className="ml-2 size-4 shrink-0 text-gray-500" />
    </Button></PopoverTrigger>
    <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[320px] p-2" align="start">
      <Input aria-label="Buscar classificação do IBS/CBS" placeholder="Código ou descrição (ex.: 000001, alimentação)" value={query} onChange={event => setQuery(event.target.value)} />
      <button type="button" className="mt-1 w-full rounded px-2 py-2 text-left text-sm hover:bg-gray-100" onClick={() => { onChange(''); setOpen(false) }}>{emptyLabel}</button>
      <div className="max-h-64 overflow-y-auto">
        {!options.length ? <p className="p-2 text-sm text-gray-500">Nenhuma classificação encontrada.</p> : null}
        {options.map(item => <button type="button" key={item.codigo} className="flex w-full items-start gap-2 rounded px-2 py-2 text-left text-sm hover:bg-gray-100"
          onClick={() => { onChange(item.codigo); setOpen(false) }}>
          <span className="flex-1"><span className="font-medium">{item.codigo}</span> · {item.nome}
            <span className="block text-xs text-gray-500">CST {item.cst} · {cstName.get(item.cst)}{item.reducao ? ` · redução de ${item.reducao}%` : ''}</span></span>
          {value === item.codigo ? <Check className="mt-0.5 size-4" /> : null}
        </button>)}
      </div>
    </PopoverContent>
  </Popover>
}
