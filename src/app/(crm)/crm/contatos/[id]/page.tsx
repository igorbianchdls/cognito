import { ContatoView } from '@/products/crm/frontend/contatos/ContatoView'

export const metadata = { title: 'Contato · CRM · Otto' }

export default async function ContatoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ContatoView id={id} />
}
