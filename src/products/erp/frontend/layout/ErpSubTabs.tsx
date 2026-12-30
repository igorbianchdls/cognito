'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { getErpPageCapabilities } from '@/products/erp/shared/moduleAccess'
import { hrefWithPeriod } from '@/products/erp/frontend/layout/tabHref'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import { getErpModule, getErpOpenTab, getErpTabGroup } from '@/products/erp/shared/navigation'

/** Abas de baixo: as páginas da aba aberta no alto (Pessoas › Clientes, Fornecedores…). Ficam logo acima dos filtros e da tabela. */
export function ErpSubTabs() {
  const router = useRouter(), access = useErpAccess()
  const [, , section, path] = (usePathname() ?? '').split('/')
  const page = getErpModule(section, path)?.id
  const bar = useRef<HTMLElement>(null)
  // No celular a barra rola para o lado; a aba aberta fica sempre à vista.
  useEffect(() => { bar.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [section, page])
  const group = getErpTabGroup(section, page)
  if (!group) return null
  const { tab, child } = getErpOpenTab(group, section, page)
  if (!tab.children) return null
  const items = tab.children.filter(item => item === child || getErpPageCapabilities(item.section, item.module).every(capability => access.can(capability)))
  return <nav ref={bar} aria-label={`Páginas de ${tab.label}`} className="erp-subtabs">
    {items.map(item => <button key={item.id} type="button" className="erp-subtab" aria-current={item === child ? 'page' : undefined} onClick={() => router.push(hrefWithPeriod(item))}>{item.label}</button>)}
  </nav>
}
