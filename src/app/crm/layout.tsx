import { InboxShell } from '@/products/crm/frontend/shell/InboxShell'

export const metadata = { title: 'CRM · Otto' }

/** CRM: atendimento no WhatsApp, Instagram e Messenger, contatos, negócios, automações, disparos e relatórios. */
export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>
}
