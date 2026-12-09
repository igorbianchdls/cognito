import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'

/** Automações: o menu do Otto aberto e o fundo das telas de gestão. */
export default function AutomacoesLayout({ children }: { children: React.ReactNode }) {
  return <AppShell defaultOpen insetClassName="bg-[#fafafa]">{children}</AppShell>
}
