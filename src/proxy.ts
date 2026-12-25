import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'
import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server'

const isPublicRoute = createRouteMatcher([
  // A raiz é a landing page; /login é a entrada (o /sign-in antigo redireciona para ela em next.config.ts).
  '/',
  '/login(.*)',
  '/sign-in(.*)',
  '/api/analytics/eventos',
  // Também do otto.js nos sites: flags e gravações (a leitura das gravações confere a sessão no handler).
  '/api/analytics/decidir',
  '/api/analytics/gravacoes',
  '/api/analytics/barra',
  '/otto-barra.js',
  // SDK para apps (arquivo estático .mjs, que o filtro de arquivos do matcher não pega).
  '/sdk/(.*)',
  '/otto-replay.js',
  '/api/crm/webhook/(.*)',
  '/api/crm/vendas/(.*)',
  '/api/crm/sair',
  // Marketing: rastreio de aberturas e cliques do e-mail (token assinado), avisos do Amazon SES (segredo no endereço) e
  // avisos da Meta (leads de anúncios; assinatura conferida no handler).
  '/api/marketing/e/(.*)',
  '/api/marketing/ses/eventos',
  '/api/marketing/anuncios/webhook',
  '/api/crm/formulario/(.*)',
  '/f/(.*)',
  '/api/inbox/webhook/(.*)',
  '/api/inbox/vendas/(.*)',
  '/api/inbox/sair',
  '/otto.js',
  // Clipes do provedor de demonstração de Marketing → Vídeos: o servidor os baixa sem sessão.
  '/marketing/videos-demo/(.*)',
  '/sign-up(.*)',
  '/sso-callback(.*)',
  '/entrando',
  '/lp(.*)',
  '/sistemas',
  '/limpeza',
  '/cursos',
  '/imobiliaria',
  '/petshop',
  '/salao',
  '/estetica',
  '/eventos',
  '/obras',
  '/construcao',
  '/marcenaria',
  '/oficina',
  '/roupas',
  '/moda',
  '/assistencia',
  '/hotel',
  '/lp-a(.*)',
  '/ottocut(.*)',
  '/ottogestao(.*)',
  '/emissor-nota-fiscal(.*)',
  '/p/(.*)',
  // Notas publicadas na web: o token do link é a credencial (conferido no servidor).
  '/n/(.*)',
  '/api/notas/publico/(.*)',
  '/__clerk/:path*',
  '/api/clerk/webhooks(.*)',
  // Clínica: página de agendamento e link de confirmação do paciente (limite por endereço e token conferidos no servidor).
  '/agendar/(.*)',
  '/api/clinica/publico/(.*)',
  // Documentação da API (página pública).
  '/desenvolvedores(.*)',
])

// These read endpoints authenticate through withErpHttp and return its JSON
// 401/403 envelope. Keep Clerk middleware active so auth() has its context.
// A API v1 do Analytics também responde 401 em JSON (aceita login ou chave de API).
const isErpJsonReadRoute = createRouteMatcher(['/api/erp/dashboards(.*)', '/api/erp/acesso', '/api/contador(.*)', '/api/analytics/v1(.*)', '/api/erp/v1(.*)', '/api/notas/v1(.*)', '/api/crm/v1(.*)'])

const isErpApiRoute = createRouteMatcher(['/api/erp(.*)'])

// Cookie de sessão ilegível (cortado ou estragado): o Clerk lança erro e todas as páginas responderiam 500, até o login.
const isCorruptedSession = (value: string) => {
  try {
    const parts = value.split('.')
    if (parts.length !== 3) return true
    for (const part of parts.slice(0, 2)) JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
    return false
  } catch { return true }
}

const handleClerkMiddleware = clerkMiddleware(async (auth, request) => {
  if (!isPublicRoute(request) && !isErpJsonReadRoute(request)) {
    // Sessão vencida numa tela aberta: o ERP recebe um 401 que sabe explicar, em vez da página 404 do Clerk.
    if (isErpApiRoute(request) && !(await auth()).userId) return NextResponse.json({
      error: { code: 'AUTH_REQUIRED', message: 'Sua sessão terminou. Entre de novo para continuar.', recovery: 'none' },
    }, { status: 401, headers: { 'Cache-Control': 'no-store' } })
    await auth.protect()
  }

  return NextResponse.next()
}, { signInUrl: '/login', signUpUrl: '/sign-up' })

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
  // MCP verifies OAuth (or the API key, in /api/agentes/mcp); internal jobs verify CRON_SECRET in their own handlers.
  if (['/api/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/mcp',
    '/api/claude/mcp', '/.well-known/oauth-protected-resource/api/claude/mcp', '/api/agentes/mcp',
    '/api/clerk/reconcile', '/api/chatgptplugin/internal/maintenance', '/api/erp/internal/automacoes', '/api/crm/internal/tick', '/api/inbox/internal/tick', '/api/notas/internal/tarefas', '/api/analytics/internal/limpeza']
    .includes(request.nextUrl.pathname)) return NextResponse.next()
  // API v1 do Analytics com chave de API (Bearer otto_sk_…) ou a especificação: o handler confere a chave.
  if (/^\/api\/(analytics|erp|notas|crm)\/v1(\/|$)/.test(request.nextUrl.pathname)
    && (/\/v1\/openapi\.json$/.test(request.nextUrl.pathname) || /^bearer\s+otto_sk_/i.test(request.headers.get('authorization') ?? ''))) return NextResponse.next()
  // Link temporário do DANFSe/XML: o token assinado é a credencial (validado no handler).
  if (request.nextUrl.pathname.startsWith('/api/public/nfse/') || request.nextUrl.pathname.startsWith('/api/public/documentos-comerciais/') || request.nextUrl.pathname.startsWith('/api/public/pacote-contador/')) return NextResponse.next()
  // Notificações dos provedores fiscais: a assinatura do provedor é conferida pelo adapter, no handler.
  if (request.nextUrl.pathname.startsWith('/api/public/fiscal/webhooks/')) return NextResponse.next()
  // Testes de tela (npm run notas:ui, marketing:editor-ui): só fora de produção e com NOTAS_TESTE_USUARIO definido.
  if (process.env.NODE_ENV !== 'production' && process.env.NOTAS_TESTE_USUARIO
    && (request.nextUrl.pathname.startsWith('/api/notas/') || request.nextUrl.pathname.startsWith('/api/marketing/') || request.nextUrl.pathname.startsWith('/api/analytics/') || request.nextUrl.pathname.startsWith('/api/crm/v1') || request.nextUrl.pathname.startsWith('/api/clinica/') || /^\/(clinica|agendar|notas|artefatos|marketing|drive|analytics|crm|atendimento|automacoes|configuracoes\/api)(\/|$)/.test(request.nextUrl.pathname))) return NextResponse.next()
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && isPublicRoute(request)) {
    return NextResponse.next()
  }
  // Sem o cookie estragado, a pessoa é tratada como quem não entrou, e o navegador o apaga.
  const corrupted = request.cookies.getAll().filter(cookie => /^__session(_|$)/.test(cookie.name) && isCorruptedSession(cookie.value)).map(cookie => cookie.name)
  if (!corrupted.length) return handleClerkMiddleware(request, event)
  for (const name of corrupted) request.cookies.delete(name)
  const response = await handleClerkMiddleware(request, event)
  for (const name of corrupted) response?.headers.append('Set-Cookie', `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`)
  return response
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/__clerk/:path*',
    '/(api|trpc)(.*)',
  ],
}
