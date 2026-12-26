// Conector MCP para agentes de IA com chave de API (Authorization: Bearer otto_sk_…), sem login OAuth: as mesmas
// ferramentas do Claude e do ChatGPT, filtradas pelos escopos da chave (src/products/mcpcore/auth/escoposChave.ts).
import { claudeHttpDependencies, handleClaudeRequest } from '@/products/mcpcore/hosts/claude/handleRequest'
import { pareceChave } from '@/products/plataforma/server/chaves'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
function handler(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  if (request.method !== 'OPTIONS' && !pareceChave(token)) return Response.json(
    { error: 'UNAUTHENTICATED', message: 'Envie uma chave de API do Otto no cabeçalho Authorization: Bearer otto_sk_… (Configurações › Tokens).' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } })
  // A chave não é presa a um domínio (o OAuth é): vale no endereço em que foi chamada, seja o domínio do Otto ou o da Vercel.
  // Sem isto o conector só aceitava o host configurado para o Claude e o domínio oficial respondia "Host não autorizado".
  const config = () => ({ ...claudeHttpDependencies.config(), resource: new URL('/api/agentes/mcp', request.url).href })
  return handleClaudeRequest(request, { ...claudeHttpDependencies, config })
}
export { handler as POST, handler as GET, handler as DELETE, handler as OPTIONS }
