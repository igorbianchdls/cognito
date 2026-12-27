'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { ErpSegmentedField } from '@/products/erp/frontend/components/ErpListControls'
import type { SaleItemType } from './salesRoutes'

/** Vazio = produtos e serviços juntos. */
export type SaleTypeFilterValue = '' | SaleItemType
/** Presente só nas telas do menu Vendas: o filtro Todos | Produtos | Serviços e quem o muda. */
export type SaleTypeFilter = { value: SaleTypeFilterValue; onChange: (value: SaleTypeFilterValue) => void }

export const SALE_TYPE_LABEL: Record<string, string> = { produto: 'Produto', servico: 'Serviço', misto: 'Produto e serviço' }

const read = (value: string | null): SaleTypeFilterValue => value === 'produto' || value === 'servico' ? value : ''

/** O tipo escolhido fica no endereço (?item=produto|servico): vale ao recarregar, compartilhar e trocar de aba. */
export function useSaleTypeFilter(): SaleTypeFilter {
  const fromUrl = read(useSearchParams().get('item'))
  const [seen, setSeen] = useState(fromUrl)
  const [value, setValue] = useState(fromUrl)
  // O endereço mudou por fora (menu, voltar do navegador): a tela acompanha.
  if (fromUrl !== seen) { setSeen(fromUrl); setValue(fromUrl) }
  return {
    value,
    onChange: next => {
      setValue(next)
      const params = new URLSearchParams(window.location.search)
      if (next) params.set('item', next); else params.delete('item')
      params.delete('novo')
      window.history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`)
    },
  }
}

export function SaleTypeField({ filter, onChanged }: { filter: SaleTypeFilter; onChanged?: () => void }) {
  return <ErpSegmentedField label="Tipo" value={filter.value || 'todos'} options={[['todos', 'Todos'], ['produto', 'Produtos'], ['servico', 'Serviços']]}
    onChange={next => { filter.onChange(next === 'todos' ? '' : next as SaleItemType); onChanged?.() }} />
}
