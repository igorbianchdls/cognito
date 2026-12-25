'use client'

import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'

/** O CRM dentro do Otto (conversas, contatos, vendas e automações). As pastas, os canais e etiquetas da caixa de entrada ficam no próprio menu do Otto. */
export function InboxShell({ children }: { children: React.ReactNode }) {
  return <AppShell insetClassName="bg-[#fafafa]">{children}</AppShell>
}
