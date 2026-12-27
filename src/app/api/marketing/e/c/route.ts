import { appDb } from '@/products/crm/server/core/db'
import { verifyClick } from '@/products/crm/server/automacoes/envio'
import { registrarClique } from '@/products/crm/server/automacoes/automacoes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Clique num link do e-mail: só redireciona para o endereço assinado no envio (nada de redirecionamento aberto). */
export async function GET(request: Request) {
  const u = new URL(request.url).searchParams
  const destino = u.get('u')
  const id = verifyClick(u.get('t'), destino, u.get('s'))
  if (!id || !destino) return new Response('Link inválido.', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  await registrarClique(appDb.service, id).catch(() => undefined)
  return new Response(null, { status: 302, headers: { location: destino, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
}
