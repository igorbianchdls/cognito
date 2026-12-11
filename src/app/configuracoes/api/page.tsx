import { Suspense } from 'react'
import { ChavesView } from '@/products/analytics/frontend/ChavesView'
import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'

export const metadata = { title: 'API e chaves · Otto' }

/** Chaves de API da empresa: valem para todos os produtos (ERP, CRM, Notas, Analytics), por isso ficam nas Configurações. */
export default function ChavesPage() {
  return <AppShell insetClassName="bg-[#fafafa]"><Suspense><ChavesView /></Suspense></AppShell>
}
