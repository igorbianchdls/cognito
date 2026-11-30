import { MarketingShell } from '@/products/marketing/frontend/shell/MarketingShell'

/** Telas do Marketing com o menu do Otto e a barra de cima. */
export default function MarketingMenuLayout({ children }: { children: React.ReactNode }) {
  return <MarketingShell>{children}</MarketingShell>
}
