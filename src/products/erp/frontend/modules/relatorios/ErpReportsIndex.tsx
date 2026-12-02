'use client'

// Página "Relatórios": todos os relatórios e dashboards em cartões, para achar pelo nome e pela descrição.
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

import { getErpSection } from '@/products/erp/shared/navigation'

function Grid({ title, items }: { title: string; items: Array<{ id: string; label: string; href: string; description: string }> }) {
  return <section className="space-y-3">
    <h2 className="text-[15px] font-semibold text-[#1f2328]">{title}</h2>
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{items.map(item => <li key={item.id}>
      <Link href={item.href} className="group flex h-full items-start gap-3 rounded-md border border-[#e3e6ea] bg-white p-4 hover:border-[#245ea6] hover:bg-[#f7f9fc]">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-[#1f2328]">{item.label}</span>
          <span className="mt-1 block text-[13px] leading-5 text-[#5b6470]">{item.description}</span>
        </span>
        <ChevronRight className="mt-0.5 size-4 shrink-0 text-[#9aa3ad] group-hover:text-[#245ea6]" />
      </Link>
    </li>)}</ul>
  </section>
}

export function ErpReportsIndex() {
  return <div className="space-y-8 px-5 py-6 md:px-8 lg:px-10">
    <header>
      <h1 className="text-[22px] font-semibold text-[#1f2328]">Relatórios</h1>
      <p className="mt-1 text-[14px] text-[#5b6470]">Escolha um relatório para ver o período, filtrar e exportar.</p>
    </header>
    <Grid title="Relatórios" items={getErpSection('relatorios').modules} />
    <Grid title="Dashboards" items={getErpSection('dashboards').modules} />
  </div>
}
