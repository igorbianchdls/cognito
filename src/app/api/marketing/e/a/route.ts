import { appDb } from '@/products/crm/server/core/db'
import { verifyTrackToken } from '@/products/crm/server/automacoes/envio'
import { registrarAbertura } from '@/products/crm/server/automacoes/automacoes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GIF transparente de 1×1. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

/**
 * Pixel de abertura do e-mail: registra a abertura do envio assinado no token. Sempre devolve a imagem (token inválido
 * ou falha no banco não registram nada, mas o e-mail não mostra imagem quebrada).
 */
export async function GET(request: Request) {
  const id = verifyTrackToken(new URL(request.url).searchParams.get('t'))
  if (id) await registrarAbertura(appDb.service, id).catch(() => undefined)
  return new Response(new Uint8Array(PIXEL), {
    status: 200,
    headers: { 'content-type': 'image/gif', 'content-length': String(PIXEL.length), 'cache-control': 'no-store, max-age=0', 'referrer-policy': 'no-referrer' },
  })
}
