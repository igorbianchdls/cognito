import { Suspense } from 'react'
import { InboxView } from '@/products/crm/frontend/atendimento/InboxView'

export const metadata = { title: 'Conversas · CRM · Otto' }

export default function InboxPage() {
  return <Suspense><InboxView /></Suspense>
}
