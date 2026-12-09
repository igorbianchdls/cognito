import { appDb } from '@/products/crm/server/core/db'
import { previewSegment } from '@/products/crm/server/contatos/segments'
import { body, handle, json } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { regras } or { segmento_id }, optional limite/inicio: how many contacts match and the first ones. */
export function POST(request: Request) {
  return handle('segmentos/previa', async who => json(200, await previewSegment(who, await body(request), appDb)))
}
