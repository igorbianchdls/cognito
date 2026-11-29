import { Suspense } from 'react'
import { ContactsView } from '@/products/crm/frontend/ContactsView'

export const metadata = { title: 'Contatos · CRM · Otto' }

export default function ContactsPage() {
  return <Suspense><ContactsView /></Suspense>
}
