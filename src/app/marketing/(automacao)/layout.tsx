import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'

/** Automações e Anúncios do Marketing: o menu do Otto aberto e o fundo das telas de gestão (sem os estilos do editor). */
export default function MarketingAutomacaoLayout({ children }: { children: React.ReactNode }) {
  return <AppShell defaultOpen insetClassName="bg-[#fafafa]">{children}</AppShell>
}
