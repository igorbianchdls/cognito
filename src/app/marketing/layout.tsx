import { MarketingShell } from '@/products/editor/frontend/shell/MarketingShell'

export const metadata = { title: 'Marketing · Otto' }

/** Marketing: vídeos com IA, sound effects e notificações, na seção Marketing do menu (o Editor tem a sua rota). */
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <MarketingShell>{children}</MarketingShell>
}
