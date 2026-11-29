import { Suspense } from 'react'
import { SegmentsView } from '@/products/crm/frontend/SegmentsView'

export const metadata = { title: 'Segmentos · Otto' }

export default function SegmentsPage() {
  return <Suspense><SegmentsView /></Suspense>
}
