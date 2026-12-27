import { appDb } from '@/products/crm/server/core/db'
import { body, handle, json } from '@/products/crm/server/core/http'
import { lerAvisos, listarAvisos } from '@/products/crm/server/core/sino'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: os avisos da pessoa (sino do menu). PATCH { ids } ou { todos: true }: marca como lidos. */
export function GET() { return handle('avisos', async quem => json(200, await listarAvisos(quem, appDb))) }
export function PATCH(request: Request) {
  return handle('avisos-ler', async quem => { await lerAvisos(quem, await body(request), appDb); return json(200, { ok: true }) })
}
