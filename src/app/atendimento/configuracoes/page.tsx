import { SettingsView } from '@/products/crm/frontend/configuracoes/SettingsView'

export const metadata = { title: 'Configurações · Atendimento · Otto' }

/** As mesmas configurações do CRM (etiquetas, respostas rápidas, horário, equipes, IA…), abertas pelo menu do Atendimento. */
export default function AtendimentoSettingsPage() {
  return <SettingsView />
}
