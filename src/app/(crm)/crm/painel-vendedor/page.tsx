import { Suspense } from 'react'
import { Page } from '@/products/plataforma/frontend/ui'
import { PainelVendedor } from '@/products/crm/frontend/vendas/PainelVendedor'

export const metadata = { title: 'Painel do vendedor · CRM · Otto' }

export default function PainelVendedorPage() {
  return <Suspense>
    <Page title="Painel do vendedor" subtitle="O seu mês: negócios do CRM e, com acesso ao ERP, vendas, meta e comissão.">
      <PainelVendedor />
    </Page>
  </Suspense>
}
