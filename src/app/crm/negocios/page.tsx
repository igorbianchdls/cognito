import { Suspense } from 'react'
import { DealsView } from '@/products/crm/frontend/DealsView'

export const metadata = { title: 'Negócios · Otto' }

export default function DealsPage() {
  return <Suspense><DealsView /></Suspense>
}
