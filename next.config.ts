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
    return { beforeFiles: [{ source: '/api/inbox/:path*', destination: '/api/crm/:path*' }], afterFiles: [], fallback: [] }
  },
  async redirects() {
    return [
      // Atendimento, Automação e CRM viraram um produto só, o CRM (novembro de 2026): links antigos continuam funcionando.
      { source: '/inbox', destination: '/crm', permanent: true },
      // Automações, Disparos e Segmentos foram para o Marketing (dezembro de 2026): Jornadas, WhatsApp e Públicos.
      ...[['automacoes', 'jornadas'], ['disparos', 'whatsapp'], ['segmentos', 'publicos']].flatMap(([de, para]) => [
        ...['/crm/', '/inbox/', '/'].flatMap(base => [
          { source: `${base}${de}`, destination: `/marketing/automacoes/${para}`, permanent: true },
          { source: `${base}${de}/:path*`, destination: `/marketing/automacoes/${para}/:path*`, permanent: true },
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
