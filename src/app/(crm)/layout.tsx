import { InboxShell } from '@/products/crm/frontend/shell/InboxShell'

export const metadata = { title: 'CRM · Otto' }

/**
 * O CRM, um produto só: conversas (/atendimento), contatos, vendas, relatórios e configurações (/crm) e automações
 * (/automacoes). A moldura é uma para os três endereços, então o menu não recarrega ao passar de um para o outro.
 */
export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>
}
