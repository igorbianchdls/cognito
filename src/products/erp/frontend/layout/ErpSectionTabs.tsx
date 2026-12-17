'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'
import { ERP_SUMMARY_TAB, getErpSection, getErpTabGroup } from '@/products/erp/shared/navigation'

export function ErpSectionTabs({
  sectionId,
  moduleId,
}: {
  sectionId: ErpSectionId
  moduleId?: ErpModuleId
}) {
  const router = useRouter()
  const bar = useRef<HTMLDivElement>(null)
  // Com muitas abas (Estoque) a barra rola para o lado; a aba aberta fica sempre à vista.
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [sectionId, moduleId])
  // Pages grouped under one menu item (Contas bancárias, Contabilidade) show only the tabs of their group.
  const group = getErpTabGroup(sectionId, moduleId)
  if (group) {
    const current = group.tabs.find(tab => tab.section === sectionId && tab.module === moduleId)!
    return <div ref={bar} className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"><Tabs value={current.id} onValueChange={(value) => { const tab = group.tabs.find(t => t.id === value); if (tab) router.push(tab.href) }}>
      <TabsList variant="underline" className="h-11 w-max gap-6" aria-label={group.label}>
        {group.tabs.map(tab => <TabsTrigger key={tab.id} value={tab.id} variant="underline" className="h-11 shrink-0 whitespace-nowrap text-sm" aria-current={tab.id === current.id ? 'page' : undefined}>{tab.label}</TabsTrigger>)}
      </TabsList>
    </Tabs></div>
  }
  const section = getErpSection(sectionId)
  // The overview and the reports share one tab bar: Resumo first, then each report.
  const reports = sectionId === 'overview' || sectionId === 'relatorios'
  const modules = reports ? [ERP_SUMMARY_TAB, ...getErpSection('relatorios').modules] : section.modules

  if (modules.length === 0) return null

  return (
    <Tabs value={sectionId === 'overview' ? ERP_SUMMARY_TAB.id : moduleId ?? modules[0]?.id ?? ''} onValueChange={(value) => {
      const nextModule = modules.find((module) => module.id === value)
      if (nextModule) router.push(nextModule.href)
    }}>
      <TabsList variant="underline" className="h-11 gap-6">
        {modules.map((module) => (
          <TabsTrigger
            key={module.id}
            value={module.id}
            variant="underline"
            className="h-11 text-sm"
          >
            {module.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

