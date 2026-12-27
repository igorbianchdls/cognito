import { appDb } from '@/products/crm/server/core/db'
import { body, handle, json } from '@/products/crm/server/core/http'
import { previewBroadcast, startBroadcast } from '@/products/crm/server/automacoes/disparos'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { confirmar? }: sem confirmar, a prévia (quantos recebem); com confirmar: true, envia agora ou agenda. */
export function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('disparo-iniciar', async who => {
    const id = (await ctx.params).id
    const input = await body(request)
    return json(200, input.confirmar === true ? await startBroadcast(who, id, appDb, { service: appDb.service }) : await previewBroadcast(who, id, appDb, { service: appDb.service }))
  })
}
