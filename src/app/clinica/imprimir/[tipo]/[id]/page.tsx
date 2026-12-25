// Folha para imprimir um registro do prontuário, sem o menu.
import { ImprimirView } from '@/products/clinica/frontend/ImprimirView'

export const metadata = { title: 'Imprimir · Clínica' }
export default async function ImprimirPage({ params }: { params: Promise<{ tipo: string; id: string }> }) {
  const { tipo, id } = await params
  return <ImprimirView tipo={tipo} id={id} />
}
