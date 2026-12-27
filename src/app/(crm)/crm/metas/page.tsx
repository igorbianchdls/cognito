import { Suspense } from 'react'
import { Page } from '@/products/analytics/frontend/ui'
import { MetasVendas } from '@/products/crm/frontend/vendas/MetasVendas'

export const metadata = { title: 'Metas · CRM · Otto' }

export default function MetasPage() {
  return <Suspense>
    <Page title="Metas" subtitle="A meta do mês da empresa e de cada vendedor, e quanto já foi vendido.">
      <MetasVendas />
    </Page>
  </Suspense>
}
