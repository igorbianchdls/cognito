import type { ReactNode } from 'react'

import { ErpSectionTabs } from '@/products/erp/frontend/layout/ErpSectionTabs'
import { getErpTabGroup } from '@/products/erp/shared/navigation'
import type { ErpModuleId, ErpSectionId } from '@/products/erp/shared/types'

export function ErpShell({
  sectionId,
  moduleId,
  hideSectionTabs = false,
  noTabs = false,
  children,
}: {
  sectionId: ErpSectionId
  moduleId?: ErpModuleId
  hideSectionTabs?: boolean
  /** Sem barra de abas nenhuma, nem a do grupo da página. */
  noTabs?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex h-full overflow-hidden bg-[#fff]">
      <div className="flex min-w-0 flex-1 flex-col">
        {!noTabs && (!hideSectionTabs || getErpTabGroup(sectionId, moduleId)) ? <div className="border-b border-[#e7e7e4] px-5 md:px-8 lg:px-10"><ErpSectionTabs sectionId={sectionId} moduleId={moduleId} /></div> : null}
        <main className="min-h-0 flex-1 overflow-auto">
          <div className={hideSectionTabs ? 'erp-workspace-surface min-h-full w-full' : 'erp-workspace-surface mx-auto min-h-full w-full max-w-7xl px-5 py-6 md:px-8 md:py-8'}>{children}</div>
        </main>
      </div>
    </div>
  )
}
