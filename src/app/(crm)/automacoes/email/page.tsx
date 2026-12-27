import { Suspense } from 'react'
import { BroadcastsView } from '@/products/crm/frontend/automacoes/BroadcastsView'
import { EmailMarca, RegrasEnvio } from '@/products/crm/frontend/automacoes/Configuracoes'
import { EmailModelos } from '@/products/crm/frontend/automacoes/EmailModelos'
import { Resultados } from '@/products/crm/frontend/automacoes/Resultados'

export const metadata = { title: 'E-mail · Otto' }

export default function EmailPage() {
  return (
    <Suspense>
      <BroadcastsView channel="email" templatesSlot={<EmailModelos />} settingsSlot={<><EmailMarca /><div className="mb-4 max-w-xl"><RegrasEnvio /></div></>} resultsSlot={<Resultados canal="email" />} />
    </Suspense>
  )
}
