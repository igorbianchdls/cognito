import { appDb } from '@/products/crm/server/core/db'
import { body, handle, json } from '@/products/crm/server/core/http'
import { syncTemplatesFor } from '@/products/crm/server/automacoes/disparos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { canal_id }: brings the review results of the number's templates from Meta. */
export function POST(request: Request) {
  return handle('modelos-sincronizar', async who => json(200, await syncTemplatesFor(who, String((await body(request)).canal_id ?? ''), appDb, { service: appDb.service })))
}
