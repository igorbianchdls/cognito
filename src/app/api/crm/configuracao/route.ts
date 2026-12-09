import { handle, json } from '@/products/crm/server/core/http'
import { configuracao } from '@/products/crm/server/atendimento/saude'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** O que falta configurar no servidor para os canais da Meta, o e-mail e o relógio (só nomes, nunca valores). */
export function GET(request: Request) {
  return handle('configuracao', async () => json(200, configuracao(new URL(request.url).origin)))
}
