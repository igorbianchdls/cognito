import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    turbopackFileSystemCacheForBuild: false,
  },
  turbopack: {
    root: process.cwd(),
  },
  serverExternalPackages: ['playwright-core', '@sparticuz/chromium'],
  outputFileTracingIncludes: {
    '/*': ['./certificates/supabase-prod-ca-2021.crt'],
  },
  // Endereços antigos da API do Inbox (webhooks da Meta e das plataformas de venda, links de descadastro já enviados).
  async rewrites() {
    return { beforeFiles: [
      { source: '/api/inbox/:path*', destination: '/api/crm/:path*' },
      // Automações viraram produto próprio (dezembro de 2026): a API antiga continua respondendo.
      { source: '/api/marketing/automacoes/:path*', destination: '/api/automacoes/:path*' },
      { source: '/api/crm/disparos/:path*', destination: '/api/automacoes/disparos/:path*' },
      { source: '/api/crm/modelos/:path*', destination: '/api/automacoes/modelos/:path*' },
    ], afterFiles: [], fallback: [] }
  },
  async redirects() {
    return [
      // A entrada passou a ser /login, no estilo da Ramp (dezembro de 2026); a busca (redirect_url, convite) vai junto.
      { source: '/sign-in', destination: '/login', permanent: false },
      { source: '/sign-in/:path*', destination: '/login', permanent: false },
      // ERP mais enxuto, como no Conta Azul (dezembro de 2026): Devoluções virou filtro e ação da venda; Separação e
      // entrega e Empréstimos saíram; o cartão de crédito abre pela conta em Contas bancárias.
      { source: '/erp/vendas/devolucoes', destination: '/erp/vendas/pedidos?devolucao=com', permanent: false },
      { source: '/erp/vendas/entregas', destination: '/erp/vendas/pedidos', permanent: false },
      { source: '/erp/financeiro/emprestimos', destination: '/erp/financeiro/contas-a-pagar', permanent: false },
      // Atendimento, Automação e CRM viraram um produto só, o CRM (novembro de 2026): links antigos continuam funcionando.
      { source: '/inbox', destination: '/atendimento', permanent: true },
      // A caixa de entrada virou o produto Atendimento (dezembro de 2026), em /atendimento; /crm?c=… continua abrindo a conversa.
      { source: '/crm', destination: '/atendimento', permanent: false },
      // Atendimento, CRM e Automações voltaram a ser um produto só: uma tela de configurações.
      { source: '/atendimento/configuracoes', destination: '/crm/configuracoes', permanent: false },
      { source: '/crm/canais', destination: '/atendimento/canais', permanent: true },
      { source: '/inbox/canais', destination: '/atendimento/canais', permanent: true },
      // Automações viraram produto próprio (dezembro de 2026), em /automacoes; antes ficavam em /marketing/automacoes.
      { source: '/marketing/automacoes', destination: '/automacoes', permanent: true },
      { source: '/marketing/automacoes/:path*', destination: '/automacoes/:path*', permanent: true },
      // Automações, Disparos e Segmentos saíram do CRM (dezembro de 2026): Jornadas, WhatsApp e Públicos.
      ...[['automacoes', 'jornadas'], ['disparos', 'whatsapp'], ['segmentos', 'publicos']].flatMap(([de, para]) => [
        // /automacoes é o produto novo: só /disparos e /segmentos na raiz são endereços antigos.
        ...['/crm/', '/inbox/', ...(de === 'automacoes' ? [] : ['/'])].flatMap(base => [
          { source: `${base}${de}`, destination: `/automacoes/${para}`, permanent: true },
          { source: `${base}${de}/:path*`, destination: `/automacoes/${para}/:path*`, permanent: true },
        ]),
      ]),
      ...['negocios', 'relatorios'].map(p => ({ source: `/inbox/${p}/:path*`, destination: `/crm/${p}/:path*`, permanent: true })),
      { source: '/inbox/:path*', destination: '/crm/:path*', permanent: true },
      { source: '/negocios', destination: '/crm/negocios', permanent: true },
      { source: '/negocios/:path*', destination: '/crm/negocios/:path*', permanent: true },
      // Notificações saíram do Marketing (dezembro de 2026).
      { source: '/marketing/notificacoes', destination: '/marketing/editor', permanent: false },
      // Postar e Agendados saíram do Marketing (novembro de 2026).
      { source: '/marketing/postar', destination: '/marketing/editor', permanent: false },
      { source: '/marketing/posts', destination: '/marketing/editor', permanent: false },
      // Social virou Marketing (novembro de 2026): links antigos continuam funcionando.
      { source: '/social', destination: '/marketing', permanent: true },
      { source: '/social/:path*', destination: '/marketing/:path*', permanent: true },
      // Spaces virou Drive (novembro de 2026): links antigos continuam funcionando.
      { source: '/editor/spaces', destination: '/drive', permanent: true },
      { source: '/editor/spaces/:path*', destination: '/drive/:path*', permanent: true },
      { source: '/editor/pastas/:id', destination: '/drive/pastas/:id', permanent: true },
      // O Editor de vídeo entrou no Marketing (dezembro de 2026): links antigos continuam funcionando.
      { source: '/editor', destination: '/marketing/editor', permanent: true },
      { source: '/editor/:path*', destination: '/marketing/editor/:path*', permanent: true },
      {
        source: '/modulos',
        destination: '/erp',
        permanent: false,
      },
      {
        source: '/modulos/:path*',
        destination: '/erp/:path*',
        permanent: false,
      },
      {
        source: '/Relatórios',
        destination: '/erp',
        permanent: false,
      },
      {
        source: '/relatórios',
        destination: '/erp',
        permanent: false,
      },
      {
        source: '/relatorios',
        destination: '/erp',
        permanent: false,
      },
    ]
  },
};

export default nextConfig;
