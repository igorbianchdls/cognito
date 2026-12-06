import { Suspense } from 'react'
import { BroadcastsView } from '@/products/crm/frontend/BroadcastsView'
import { EmailMarca, RegrasEnvio } from '@/products/marketing/frontend/automacoes/Configuracoes'
import { EmailModelos } from '@/products/marketing/frontend/automacoes/EmailModelos'
import { Resultados } from '@/products/marketing/frontend/automacoes/Resultados'

export const metadata = { title: 'E-mail · Otto' }

export default function EmailPage() {
  return (
    <Suspense>
      <BroadcastsView channel="email" templatesSlot={<EmailModelos />} settingsSlot={<><EmailMarca /><div className="mb-4 max-w-xl"><RegrasEnvio /></div></>} resultsSlot={<Resultados canal="email" />} />
    </Suspense>
  )
}
