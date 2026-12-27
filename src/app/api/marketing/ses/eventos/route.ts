import { timingSafeEqual } from 'node:crypto'
import { appDb } from '@/products/crm/server/core/db'
import { eventoSes } from '@/products/crm/server/automacoes/automacoes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const igual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Avisos do Amazon SES pelo SNS (entregas, devoluções, reclamações). O endereço leva ?k=SES_EVENTOS_SEGREDO. */
export async function POST(request: Request) {
  const segredo = process.env.SES_EVENTOS_SEGREDO
  const k = new URL(request.url).searchParams.get('k') ?? ''
  if (!segredo || segredo.length < 16 || !igual(k, segredo)) return Response.json({ erro: 'Não autorizado.' }, { status: 401 })
  const raw = await request.text()
  if (raw.length > 256 * 1024) return Response.json({ erro: 'Grande demais.' }, { status: 413 })
  let msg: { Type?: string; SubscribeURL?: string; Message?: string }
  try { msg = JSON.parse(raw) } catch { return Response.json({ erro: 'Inválido.' }, { status: 400 }) }
  // Confirmação da assinatura do tópico: só segue links da própria AWS.
  if (msg.Type === 'SubscriptionConfirmation' && msg.SubscribeURL) {
    const u = new URL(msg.SubscribeURL)
    if (u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname)) await fetch(u, { signal: AbortSignal.timeout(10000) }).catch(() => undefined)
    return Response.json({ ok: true })
  }
  let ev: unknown = msg
  if (msg.Type === 'Notification' && msg.Message) { try { ev = JSON.parse(msg.Message) } catch { return Response.json({ ok: false }) } }
  return Response.json(await eventoSes(appDb.service, ev as Parameters<typeof eventoSes>[1]))
}
