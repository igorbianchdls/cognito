import { Suspense } from 'react'
import { BroadcastsView } from '@/products/crm/frontend/BroadcastsView'
import { SmsConfig } from '@/products/marketing/frontend/automacoes/Configuracoes'
import { Resultados } from '@/products/marketing/frontend/automacoes/Resultados'

export const metadata = { title: 'SMS · Otto' }

export default function SmsPage() {
  return <Suspense><BroadcastsView channel="sms" settingsSlot={<SmsConfig />} resultsSlot={<Resultados canal="sms" />} /></Suspense>
}
