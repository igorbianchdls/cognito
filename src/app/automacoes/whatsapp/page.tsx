import { Suspense } from 'react'
import { BroadcastsView } from '@/products/automacoes/frontend/BroadcastsView'
import { Resultados } from '@/products/automacoes/frontend/Resultados'

export const metadata = { title: 'WhatsApp · Otto' }

export default function WhatsAppPage() {
  return <Suspense><BroadcastsView channel="whatsapp" resultsSlot={<Resultados canal="whatsapp" />} /></Suspense>
}
