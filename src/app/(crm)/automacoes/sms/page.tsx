import { Suspense } from 'react'
import { BroadcastsView } from '@/products/crm/frontend/automacoes/BroadcastsView'
import { SmsConfig } from '@/products/crm/frontend/automacoes/Configuracoes'
import { Resultados } from '@/products/crm/frontend/automacoes/Resultados'

export const metadata = { title: 'SMS · Otto' }

export default function SmsPage() {
  return <Suspense><BroadcastsView channel="sms" settingsSlot={<SmsConfig />} resultsSlot={<Resultados canal="sms" />} /></Suspense>
}
