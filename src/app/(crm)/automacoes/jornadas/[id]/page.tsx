import { FlowEditor } from '@/products/crm/frontend/automacoes/FlowEditor'

export const metadata = { title: 'Automação · Otto' }

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <FlowEditor flowId={id} />
}
