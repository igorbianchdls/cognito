import { appDb } from '@/products/crm/server/db'
import { handle, json } from '@/products/crm/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

import { cancelBroadcast } from '@/products/automacoes/server/disparos'

/** POST: stops a scheduled or running broadcast (what was sent stays sent). */
export function POST(_: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('disparo-cancelar', async who => json(200, await cancelBroadcast(who, (await ctx.params).id, appDb, { service: appDb.service })))
}
