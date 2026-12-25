import { appDb, InboxError } from '@/products/crm/server/core/db'
import { body, handle, json, UUID } from '@/products/crm/server/core/http'
import { lerQr } from '@/products/crm/server/atendimento/qrcode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** POST { novo?: true }: o QR Code atual do canal, ou que ele já conectou. Com `novo`, religa um canal que caiu ou foi desconectado. */
export function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle('canal-qrcode', async who => {
    const { id } = await ctx.params
    if (!UUID.test(id)) throw new InboxError('NOT_FOUND', 'Canal não encontrado.', 404)
    return json(200, await lerQr(who, id, (await body(request)).novo === true, { db: appDb, origem: new URL(request.url).origin }))
  })
}
