import { EmpresaView } from '@/products/crm/frontend/EmpresasView'

export const metadata = { title: 'Empresa · CRM · Otto' }

export default async function EmpresaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <EmpresaView id={id} />
}
