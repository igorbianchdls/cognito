import { Suspense } from 'react'
import { ReportsView } from '@/products/crm/frontend/ReportsView'

export const metadata = { title: 'Relatórios · Otto' }

export default function ReportsPage() {
  return <Suspense><ReportsView /></Suspense>
}
