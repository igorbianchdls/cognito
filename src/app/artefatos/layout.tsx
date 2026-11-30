import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import { NotasApp } from '@/products/notas/frontend/NotasApp'

/** Artefatos: a galeria dos artefatos (páginas em HTML criadas pelo Claude ou pelo ChatGPT), dentro da aba Notas do menu. */
export default function ArtefatosLayout({ children }: { children: React.ReactNode }) {
  return <AppShell notas="artefatos"><NotasApp>{children}</NotasApp></AppShell>
}
