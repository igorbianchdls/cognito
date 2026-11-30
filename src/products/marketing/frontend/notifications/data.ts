// Avisos de exemplo do modo sem login (Drive); com login, vêm do banco.

export type NotificationKind = 'publicado' | 'erro' | 'comentario' | 'agendado' | 'armazenamento' | 'conta' | 'plugin' | 'arquivos' | 'notas'
export type AppNotification = { id: string; kind: NotificationKind; title: string; text: string; date: string; read: boolean; href?: string; action?: string }

export const kindInfo: Record<NotificationKind, { label: string; group: 'Publicações' | 'Comentários' | 'Contas' | 'Arquivos' | 'Sistema' }> = {
  publicado: { label: 'Post publicado', group: 'Publicações' },
  erro: { label: 'Falha ao publicar', group: 'Publicações' },
  agendado: { label: 'Lembrete de agendamento', group: 'Publicações' },
  comentario: { label: 'Comentários e menções', group: 'Comentários' },
  conta: { label: 'Contas conectadas', group: 'Contas' },
  plugin: { label: 'Ações do ChatGPT e do Claude', group: 'Sistema' },
  armazenamento: { label: 'Armazenamento', group: 'Arquivos' },
  arquivos: { label: 'Envio de arquivos', group: 'Arquivos' },
  notas: { label: 'Notas: menções, comentários e lembretes', group: 'Comentários' },
}

export const seedNotifications: AppNotification[] = [
  { id: 'n8', kind: 'arquivos', title: '4 arquivos enviados', text: 'Gravações do apresentador e B-roll chegaram em Vídeos brutos.', date: '2026-10-29T10:15', read: true, href: '/drive/pastas/brutos', action: 'Abrir pasta' },
  { id: 'n9', kind: 'armazenamento', title: 'Você usou 24% do espaço', text: '1,2 GB de 5 GB. Vídeos brutos ocupam a maior parte.', date: '2026-10-28T09:00', read: true, href: '/drive', action: 'Abrir o Drive' },
]
