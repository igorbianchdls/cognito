'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

import { ChevronDown } from 'lucide-react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getErpPageCapabilities } from '@/products/erp/shared/moduleAccess'
import { useErpAccess } from '@/products/erp/frontend/hooks/useErpAccess'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'
import { ERP_SUMMARY_TAB, getErpOpenTab, getErpSection, getErpTabGroup } from '@/products/erp/shared/navigation'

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
  const bar = useRef<HTMLDivElement>(null)
  // Com muitas abas (Estoque) a barra rola para o lado; a aba aberta fica sempre à vista.
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [sectionId, moduleId])
  // Pages grouped under one menu item (Contas bancárias, Contabilidade) show only the tabs of their group.
  const group = getErpTabGroup(sectionId, moduleId)
  if (group) {
    const { tab: current, child } = getErpOpenTab(group, sectionId, moduleId)
    // O perfil só vê as abas que pode abrir (a aba aberta sempre aparece).
    const visible = group.tabs.filter(tab => tab === current || canOpen(tab.section, tab.module))
    const main = visible.filter(tab => !tab.more), more = visible.filter(tab => tab.more)
    const moreOpen = more.includes(current)
    const openTab = (href: string) => {
      const kept = group.keepParam ? new URLSearchParams(window.location.search).get(group.keepParam) : null
      router.push(kept ? `${href}?${group.keepParam}=${encodeURIComponent(kept)}` : href)
    }
    return <div ref={bar} className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max items-center gap-6">
        <Tabs value={moreOpen ? '' : current.id} onValueChange={(value) => { const tab = main.find(t => t.id === value); if (tab) openTab(tab.href) }}>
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
            {more.map(tab => <DropdownMenuItem key={tab.id} onSelect={() => router.push(tab.href)}>{tab.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu> : null}
      </div>
      {current.children ? <nav aria-label={`Cadastros de ${current.label.toLowerCase()}`} className="flex w-max gap-1.5 pb-3">
        {current.children.filter(item => item === child || canOpen(item.section, item.module)).map(item => <button key={item.id} type="button" onClick={() => router.push(item.href)} aria-current={item === child ? 'page' : undefined}
          className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] transition ${item === child ? 'bg-[#111] text-white' : 'bg-[#f2f2ef] text-[#444] hover:bg-[#e8e8e4]'}`}>{item.label}</button>)}
      </nav> : null}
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

