// Categories of a company (shared.empresas.categoria): the focus of Otto for it. They decide which sections of the menu
// show, in which order, and where the app opens. One place for the rule, used by the browser and the server.

export const CATEGORIAS = ['marketing', 'gestao', 'atendimento', 'completo'] as const
export type Categoria = (typeof CATEGORIAS)[number]
export const isCategoria = (v: unknown): v is Categoria => typeof v === 'string' && (CATEGORIAS as readonly string[]).includes(v)

export const categoriaInfo: Record<Categoria, { nome: string; descricao: string }> = {
  marketing: { nome: 'Marketing', descricao: 'Automações de marketing (jornadas, e-mail, SMS e WhatsApp), atendimento e CRM.' },
  gestao: { nome: 'Gestão', descricao: 'Vendas, compras, estoque, financeiro e cadastros.' },
  atendimento: { nome: 'CRM', descricao: 'Atendimento no WhatsApp, Instagram e Messenger, contatos, negócios e automações de marketing.' },
  completo: { nome: 'Completo', descricao: 'Tudo do Otto: gestão, automações, atendimento e CRM.' },
}

/** Sections of the menu (their ids in nav/secoes.ts). */
export type SecaoId = 'inicio' | 'vendas' | 'compras' | 'estoque' | 'financeiro' | 'relatorios' | 'cadastros' | 'ajustes' | 'atendimento' | 'crm' | 'automacoes'

/** The sections each category shows, in the order they appear. */
export const secoesPorCategoria: Record<Categoria, SecaoId[]> = {
  marketing: ['automacoes', 'atendimento', 'crm'],
  gestao: ['inicio', 'vendas', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes'],
  atendimento: ['atendimento', 'crm', 'automacoes'],
  completo: ['automacoes', 'inicio', 'vendas', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes', 'atendimento', 'crm'],
}

/** Where the app opens (the "/" address) for each category. */
export const inicioPorCategoria: Record<Categoria, string> = { marketing: '/automacoes/jornadas', gestao: '/erp', atendimento: '/atendimento', completo: '/erp' }
