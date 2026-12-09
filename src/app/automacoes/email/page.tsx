import { Suspense } from 'react'
import { BroadcastsView } from '@/products/automacoes/frontend/BroadcastsView'
import { EmailMarca, RegrasEnvio } from '@/products/automacoes/frontend/Configuracoes'
import { EmailModelos } from '@/products/automacoes/frontend/EmailModelos'
import { Resultados } from '@/products/automacoes/frontend/Resultados'

export const metadata = { title: 'E-mail · Otto' }

export default function EmailPage() {
  return (
    <Suspense>
      <BroadcastsView channel="email" templatesSlot={<EmailModelos />} settingsSlot={<><EmailMarca /><div className="mb-4 max-w-xl"><RegrasEnvio /></div></>} resultsSlot={<Resultados canal="email" />} />
    </Suspense>
  )
}
