import { InboxShell } from '@/products/crm/frontend/shell/InboxShell'

export const metadata = { title: 'CRM · Otto' }

/** CRM: atendimento no WhatsApp, Instagram e Messenger, contatos, negócios, e relatórios (jornadas, disparos, e-mail e SMS ficam no produto Automações). */
export default function CrmLayout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>
}
