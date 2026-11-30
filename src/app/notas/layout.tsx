import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import { NotasApp } from '@/products/notas/frontend/NotasApp'

/** Notas: páginas e bases de dados, no estilo do Notion. As páginas ficam no menu do Otto, na aba Notas. */
export default function NotasLayout({ children }: { children: React.ReactNode }) {
  return <AppShell notas><NotasApp>{children}</NotasApp></AppShell>
}
