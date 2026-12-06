import { InboxShell } from '@/products/crm/frontend/shell/InboxShell'

export const metadata = { title: 'CRM · Otto' }

/** CRM: atendimento no WhatsApp, Instagram e Messenger, contatos, negócios, e relatórios (automações e disparos ficam no Marketing). */
export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>
}
