import { after } from 'next/server'
import { appDb } from '@/products/crm/server/core/db'
import { validSignature } from '@/products/crm/server/atendimento/meta'
import { receberWebhook } from '@/products/marketing/server/anuncios/leads'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** A Meta confere o webhook uma vez, ao configurar: responde o desafio se o token bate. */
export function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const expected = process.env.INBOX_META_VERIFY_TOKEN
  if (expected && q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') === expected) return new Response(q.get('hub.challenge') ?? '', { status: 200 })
  return new Response('forbidden', { status: 403 })
}

/** Leads novos dos formulários (campo leadgen da página). Assinado pela Meta; responde na hora e processa depois. */
export async function POST(request: Request) {
  const raw = await request.text()
  if (raw.length > 256 * 1024) return new Response('too large', { status: 413 })
  if (!validSignature(raw, request.headers.get('x-hub-signature-256'), process.env.INBOX_META_APP_SECRET ?? '')) return new Response('invalid signature', { status: 401 })
  let payload: unknown
  try { payload = JSON.parse(raw) } catch { return new Response('invalid', { status: 400 }) }
  after(async () => { await receberWebhook(appDb.service, payload).catch(e => console.error(JSON.stringify({ scope: 'marketing', code: 'LEAD_WEBHOOK_FAILED', message: (e as Error).message }))) })
  return new Response('ok', { status: 200 })
}
