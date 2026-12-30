import type { ReactNode } from 'react'

import { ErpSubTabs } from '@/products/erp/frontend/layout/ErpSubTabs'

/** Alto dos relatórios, igual ao dos painéis de Meu Negócio: título, botões da tela (`children`) e as abas de baixo. */
export function ReportHeader({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <>
    <div className="erp-dashboard-header">
      <div className="min-w-0">
        <p className="erp-workspace-eyebrow">Meu Negócio</p>
        <h1 className="erp-workspace-title">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-gray-600">{description}</p>
      </div>
      <div className="flex gap-2 print:hidden">{children}</div>
    </div>
    <ErpSubTabs />
  </>
}
