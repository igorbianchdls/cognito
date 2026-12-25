// Categories of a company (shared.empresas.categoria): the focus of Otto for it. They decide which sections of the menu
// show, in which order, and where the app opens. One place for the rule, used by the browser and the server.

export const CATEGORIAS = ['marketing', 'gestao', 'atendimento', 'clinica', 'completo'] as const
export type Categoria = (typeof CATEGORIAS)[number]
export const isCategoria = (v: unknown): v is Categoria => typeof v === 'string' && (CATEGORIAS as readonly string[]).includes(v)

export const categoriaInfo: Record<Categoria, { nome: string; descricao: string }> = {
  marketing: { nome: 'Marketing', descricao: 'Editor de vídeo, vídeos com IA, automações de marketing, anúncios, analytics e CRM.' },
  gestao: { nome: 'Gestão', descricao: 'Vendas, compras, estoque, financeiro e cadastros.' },
  atendimento: { nome: 'CRM', descricao: 'Atendimento no WhatsApp, Instagram e Messenger, contatos, negócios e automações de marketing.' },
  clinica: { nome: 'Clínica', descricao: 'Agenda, pacientes, prontuário e convênios, com financeiro, WhatsApp e CRM.' },
  completo: { nome: 'Completo', descricao: 'Tudo do Otto: marketing, gestão e CRM.' },
}

/** Sections of the menu (their ids in nav/secoes.ts). */
export type SecaoId = 'inicio' | 'vendas' | 'compras' | 'estoque' | 'financeiro' | 'relatorios' | 'cadastros' | 'ajustes' | 'marketing' | 'notas' | 'analytics' | 'atendimento' | 'crm' | 'automacoes' | 'anuncios' | 'swipe' | 'clinica'

/** The sections each category shows, in the order they appear. */
export const secoesPorCategoria: Record<Categoria, SecaoId[]> = {
  marketing: ['marketing', 'swipe', 'automacoes', 'anuncios', 'notas', 'analytics', 'atendimento', 'crm'],
  gestao: ['inicio', 'vendas', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes'],
  atendimento: ['atendimento', 'crm', 'automacoes'],
  clinica: ['clinica', 'inicio', 'vendas', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes', 'atendimento', 'crm', 'automacoes'],
  completo: ['marketing', 'swipe', 'automacoes', 'anuncios', 'notas', 'analytics', 'inicio', 'vendas', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes', 'atendimento', 'crm'],
}

/** Where the app opens (the "/" address) for each category. */
export const inicioPorCategoria: Record<Categoria, string> = { marketing: '/marketing/editor', gestao: '/erp', atendimento: '/atendimento', clinica: '/clinica/agenda', completo: '/erp' }
