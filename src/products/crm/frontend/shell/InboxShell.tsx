'use client'

import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'

/** O CRM e o Atendimento dentro do Otto. As pastas, caixas e etiquetas da caixa de entrada ficam no próprio menu do Otto. */
export function InboxShell({ children }: { children: React.ReactNode }) {
  return <AppShell insetClassName="bg-[#fafafa]">{children}</AppShell>
}
