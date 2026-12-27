import { Suspense } from 'react'
import { Page } from '@/products/plataforma/frontend/ui'
import { RelatorioVendas } from '@/products/crm/frontend/vendas/RelatorioVendas'
import { ReportsView } from '@/products/crm/frontend/relatorios/ReportsView'

export const metadata = { title: 'Relatórios · CRM · Otto' }

export default function ReportsPage() {
  return <Suspense>
    <Page title="Relatórios" subtitle="Vendas e metas do time, e o atendimento, as automações e os disparos.">
      <RelatorioVendas />
    </Page>
    <ReportsView />
  </Suspense>
}
