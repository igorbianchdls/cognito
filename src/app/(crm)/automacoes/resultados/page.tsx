import { Page } from '@/products/plataforma/frontend/ui'
import { Resultados } from '@/products/crm/frontend/automacoes/Resultados'

export const metadata = { title: 'Resultados das automações · Otto' }

export default function ResultadosPage() {
  return <Page title="Resultados" subtitle="O que as jornadas e campanhas enviaram e o que aconteceu depois, em todos os canais."><Resultados /></Page>
}
