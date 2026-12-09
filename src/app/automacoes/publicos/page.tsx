import { Suspense } from 'react'
import { SegmentsView } from '@/products/automacoes/frontend/SegmentsView'
import { AlcancePorCanal, ImportarLista } from '@/products/automacoes/frontend/Publicos'

export const metadata = { title: 'Públicos · Otto' }

export default function PublicosPage() {
  return (
    <Suspense>
      <SegmentsView extra={<div className="grid gap-4 lg:grid-cols-2"><ImportarLista /><AlcancePorCanal /></div>} />
    </Suspense>
  )
}
