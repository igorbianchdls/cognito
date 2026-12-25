import { after } from 'next/server'
import { appDb } from '@/products/crm/server/core/db'
import { assinaturaValida, avisoLimpo } from '@/products/crm/server/atendimento/evolution'
import { mediaStore } from '@/products/crm/server/atendimento/media'
import { processWebhook, storeWebhook } from '@/products/crm/server/atendimento/webhooks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Mensagens, situações e conexão dos números por QR Code. Cada instância manda a assinatura que o Otto pôs nela ao
 * criar. Como nos avisos da Meta: guarda primeiro (sem isso a Evolution recebe erro e manda de novo), depois processa.
 */
export async function POST(request: Request) {
  const raw = await request.text()
  if (raw.length > 4 * 1024 * 1024) return new Response('too large', { status: 413 })
  let payload: { instance?: unknown }
  try { payload = JSON.parse(raw) } catch { return new Response('invalid', { status: 400 }) }
  if (!payload || !assinaturaValida(payload.instance, request.headers.get('x-otto-assinatura'))) return new Response('invalid signature', { status: 401 })
  let id: string
  try {
    id = await storeWebhook(appDb.service, avisoLimpo(payload), 'evolution')
  } catch (error) {
    console.error(JSON.stringify({ scope: 'crm', code: 'WEBHOOK_NOT_STORED', message: (error as Error).message }))
    return new Response('try again', { status: 503 })
  }
  after(async () => { await processWebhook(id, { service: appDb.service, storeMedia: mediaStore(appDb.service) }) })
  return new Response('ok', { status: 200 })
}
