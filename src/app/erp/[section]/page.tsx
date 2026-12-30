import { redirect } from 'next/navigation'

import { getErpSection } from '@/products/erp/shared/navigation'

export default async function ErpSectionRoute({
  params,
}: {
  params: Promise<{ section: string }>
}) {
  const { section } = await params
  // Endereço antigo da lista de relatórios: hoje eles são abas de Meu Negócio.
  if (section === 'relatorios') redirect('/erp')
  const sectionConfig = getErpSection(section)

  if (sectionConfig.id === 'overview' || sectionConfig.modules.length === 0) {
    redirect('/erp')
  }

  redirect(sectionConfig.href)
}
