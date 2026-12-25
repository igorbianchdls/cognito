import { appDb, InboxError } from '@/products/crm/server/core/db'
import { connectWhatsApp, createTestChannel } from '@/products/crm/server/atendimento/actions'
import { conectarQr } from '@/products/crm/server/atendimento/qrcode'
import { body, handle, json } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** POST { tipo: 'teste', nome } or { tipo: 'whatsapp', nome, phoneNumberId, businessAccountId, token } or { tipo: 'qrcode', nome, aceite: true }. */
export function POST(request: Request) {
  return handle('canais', async who => {
    const input = await body(request)
    if (input.tipo === 'teste') return json(201, await createTestChannel(who, input.nome, { db: appDb }))
    if (input.tipo === 'whatsapp') return json(201, await connectWhatsApp(who, input, { db: appDb }))
    if (input.tipo === 'qrcode') return json(201, await conectarQr(who, input, { db: appDb, origem: new URL(request.url).origin }))
    throw new InboxError('INVALID', 'Tipo de canal inválido.')
  })
}
