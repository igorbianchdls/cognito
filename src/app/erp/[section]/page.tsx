import { redirect } from 'next/navigation'

import ErpPage from '@/products/erp/frontend/pages/ErpPage'
import { getErpSection } from '@/products/erp/shared/navigation'

export default async function ErpSectionRoute({
  params,
}: {
  params: Promise<{ section: string }>
}) {
  const { section } = await params
  // /erp/relatorios: todos os relatórios e dashboards em cartões.
  if (section === 'relatorios') return <ErpPage section="relatorios" reportsIndex />
  const sectionConfig = getErpSection(section)

  if (sectionConfig.id === 'overview' || sectionConfig.modules.length === 0) {
    redirect('/erp')
  }

  redirect(sectionConfig.href)
}
