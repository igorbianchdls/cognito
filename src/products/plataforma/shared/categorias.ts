// Categories of a company (shared.empresas.categoria): the focus of Otto for it. They decide which sections of the menu
// show, in which order, and where the app opens. One place for the rule, used by the browser and the server.

// "marketing" saiu em dezembro de 2026 (os produtos de marketing foram removidos); empresas que ainda tenham esse valor no
// banco são lidas como "completo" (server/empresa.ts).
export const CATEGORIAS = ['gestao', 'atendimento', 'clinica', 'completo'] as const
export type Categoria = (typeof CATEGORIAS)[number]
export const isCategoria = (v: unknown): v is Categoria => typeof v === 'string' && (CATEGORIAS as readonly string[]).includes(v)

export const categoriaInfo: Record<Categoria, { nome: string; descricao: string }> = {
  gestao: { nome: 'Gestão', descricao: 'Vendas, compras, estoque, financeiro e cadastros.' },
  atendimento: { nome: 'CRM', descricao: 'Atendimento no WhatsApp, Instagram e Messenger, contatos, vendas e automações.' },
  clinica: { nome: 'Clínica', descricao: 'Agenda, pacientes, prontuário e convênios, com financeiro, WhatsApp e CRM.' },
  completo: { nome: 'Completo', descricao: 'Tudo do Otto: gestão e CRM.' },
}

/** Sections of the menu (their ids in nav/secoes.ts). */
export type SecaoId = 'inicio' | 'vendas' | 'ecommerce' | 'compras' | 'estoque' | 'financeiro' | 'relatorios' | 'cadastros' | 'ajustes' | 'crm' | 'clinica'

/** The sections each category shows, in the order they appear. */
export const secoesPorCategoria: Record<Categoria, SecaoId[]> = {
  gestao: ['inicio', 'vendas', 'ecommerce', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes'],
  atendimento: ['crm'],
  clinica: ['clinica', 'inicio', 'vendas', 'ecommerce', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes', 'crm'],
  completo: ['inicio', 'vendas', 'ecommerce', 'financeiro', 'compras', 'estoque', 'relatorios', 'cadastros', 'ajustes', 'crm'],
}

/** Where the app opens (the "/" address) for each category. */
export const inicioPorCategoria: Record<Categoria, string> = { gestao: '/erp', atendimento: '/atendimento', clinica: '/clinica/agenda', completo: '/erp' }
