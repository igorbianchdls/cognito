// Conector MCP para agentes de IA com chave de API (Authorization: Bearer otto_sk_…), sem login OAuth: as mesmas
// ferramentas do Claude e do ChatGPT, filtradas pelos escopos da chave (src/products/mcpcore/auth/escoposChave.ts).
import { handleClaudeRequest } from '@/products/mcpcore/hosts/claude/handleRequest'
import { pareceChave } from '@/products/analytics/server/chaves'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
function handler(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  if (request.method !== 'OPTIONS' && !pareceChave(token)) return Response.json(
    { error: 'UNAUTHENTICATED', message: 'Envie uma chave de API do Otto no cabeçalho Authorization: Bearer otto_sk_… (Configurações › API e chaves).' },
    { status: 401, headers: { 'Cache-Control': 'no-store' } })
  return handleClaudeRequest(request)
}
export { handler as POST, handler as GET, handler as DELETE, handler as OPTIONS }
