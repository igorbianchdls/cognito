import { PacienteView } from '@/products/clinica/frontend/PacienteView'

export default async function PacientePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <PacienteView key={id} id={id} />
}
