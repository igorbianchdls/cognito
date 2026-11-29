import { Suspense } from 'react'
import { NegociosView } from '@/products/crm/frontend/NegociosView'

export const metadata = { title: 'Negócios · CRM · Otto' }

export default function NegociosPage() {
  return <Suspense><NegociosView /></Suspense>
}
