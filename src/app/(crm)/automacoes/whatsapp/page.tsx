import { Suspense } from 'react'
import { BroadcastsView } from '@/products/crm/frontend/automacoes/BroadcastsView'
import { Resultados } from '@/products/crm/frontend/automacoes/Resultados'

export const metadata = { title: 'WhatsApp · Otto' }

export default function WhatsAppPage() {
  return <Suspense><BroadcastsView channel="whatsapp" resultsSlot={<Resultados canal="whatsapp" />} /></Suspense>
}
