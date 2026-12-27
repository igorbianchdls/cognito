import { appDb } from '@/products/crm/server/core/db'
import { handle, json } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { cancelBroadcast } from '@/products/crm/server/automacoes/disparos'

/** POST: stops a scheduled or running broadcast (what was sent stays sent). */
export function POST(_: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('disparo-cancelar', async who => json(200, await cancelBroadcast(who, (await ctx.params).id, appDb, { service: appDb.service })))
}
