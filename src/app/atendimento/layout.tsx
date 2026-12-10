import { InboxShell } from '@/products/crm/frontend/shell/InboxShell'

export const metadata = { title: 'Atendimento · Otto' }

/** Atendimento: caixa de entrada do WhatsApp, Instagram e Messenger, com a equipe. O código e as tabelas são do CRM. */
export default function AtendimentoLayout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>
}
