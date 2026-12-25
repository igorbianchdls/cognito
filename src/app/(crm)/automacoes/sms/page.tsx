import { Suspense } from 'react'
import { BroadcastsView } from '@/products/automacoes/frontend/BroadcastsView'
import { SmsConfig } from '@/products/automacoes/frontend/Configuracoes'
import { Resultados } from '@/products/automacoes/frontend/Resultados'

export const metadata = { title: 'SMS · Otto' }

export default function SmsPage() {
  return <Suspense><BroadcastsView channel="sms" settingsSlot={<SmsConfig />} resultsSlot={<Resultados canal="sms" />} /></Suspense>
}
