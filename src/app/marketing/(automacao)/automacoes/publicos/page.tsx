import { Suspense } from 'react'
import { SegmentsView } from '@/products/crm/frontend/SegmentsView'
import { AlcancePorCanal, ImportarLista } from '@/products/marketing/frontend/automacoes/Publicos'

export const metadata = { title: 'Públicos · Otto' }

export default function PublicosPage() {
  return (
    <Suspense>
      <SegmentsView extra={<div className="grid gap-4 lg:grid-cols-2"><ImportarLista /><AlcancePorCanal /></div>} />
    </Suspense>
  )
}
