'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

import { ChevronDown } from 'lucide-react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getErpPageCapabilities } from '@/products/erp/shared/moduleAccess'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'
import { useContadores } from '@/products/plataforma/frontend/nav/useContadores'
import { companySells, ERP_SUMMARY_TAB, getErpOpenTab, getErpSection, getErpTabGroup, type ErpTab } from '@/products/erp/shared/navigation'

export function ErpSectionTabs({
  sectionId,
  moduleId,
}: {
  sectionId: ErpSectionId
  moduleId?: ErpModuleId
}) {
  const router = useRouter()
  const access = useErpAccess()
  // O perfil só vê as abas que pode abrir; enquanto as permissões carregam, só as da própria área.
  const canOpen = (section: string, module: string) => getErpPageCapabilities(section, module).every(capability =>
    access.can(capability) || ((access.loading || access.error) && getErpPageCapabilities(sectionId)[0] === capability))
  const { vende } = useContadores()
  const bar = useRef<HTMLDivElement>(null)
  // Com muitas abas (Estoque) a barra rola para o lado; a aba aberta fica sempre à vista.
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [sectionId, moduleId])
  // Pages grouped under one menu item (Contas bancárias, Contabilidade) show only the tabs of their group.
  const group = getErpTabGroup(sectionId, moduleId)
  if (group) {
    const { tab: current } = getErpOpenTab(group, sectionId, moduleId)
    // Só as abas que o perfil pode abrir e do que a empresa vende (a aba aberta sempre aparece).
    // Uma aba com páginas dentro aparece se alguma abrir, e leva à primeira que o perfil pode ver.
    const target = (tab: ErpTab) => canOpen(tab.section, tab.module) ? tab : tab.children?.find(item => canOpen(item.section, item.module))
    const visible = group.tabs.filter(tab => tab === current || (target(tab) && companySells(vende, tab.sells)))
    const main = visible.filter(tab => !tab.more), more = visible.filter(tab => tab.more)
    const moreOpen = more.includes(current)
    return <div ref={bar} className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max items-center gap-6">
        <Tabs value={moreOpen ? '' : current.id} onValueChange={(value) => { const tab = main.find(t => t.id === value); if (tab) router.push((target(tab) ?? tab).href) }}>
          <TabsList variant="underline" className="h-11 w-max gap-6" aria-label={group.label}>
            {main.map(tab => <TabsTrigger key={tab.id} value={tab.id} variant="underline" className="h-11 shrink-0 whitespace-nowrap text-sm" aria-current={tab.id === current.id ? 'page' : undefined}>{tab.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        {more.length ? <DropdownMenu>
          {/* "Mais": com uma dessas abertas, o botão mostra o nome dela e fica marcado. */}
          <DropdownMenuTrigger className={`relative flex h-11 shrink-0 items-center gap-1 whitespace-nowrap text-sm outline-none ${moreOpen ? 'font-medium text-[#111] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#111]' : 'text-gray-600 hover:text-gray-900'}`}
            aria-current={moreOpen ? 'page' : undefined}>
            {moreOpen ? current.label : 'Mais'}<ChevronDown className="size-3.5" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {more.map(tab => <DropdownMenuItem key={tab.id} onSelect={() => router.push((target(tab) ?? tab).href)}>{tab.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu> : null}
      </div>
    </div>
  }
  const section = getErpSection(sectionId)
  // The overview and the reports share one tab bar: Resumo first, then each report.
  const reports = sectionId === 'overview' || sectionId === 'relatorios'
  const modules = reports ? [ERP_SUMMARY_TAB, ...getErpSection('relatorios').modules] : section.modules.filter(module => module.id === moduleId || canOpen(section.id, module.id))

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

