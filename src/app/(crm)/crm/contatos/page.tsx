import { Suspense } from 'react'
import { ContatosView } from '@/products/crm/frontend/contatos/ContatosView'

export const metadata = { title: 'Contatos · CRM · Otto' }

export default function ContactsPage() {
  return <Suspense><ContatosView /></Suspense>
}
