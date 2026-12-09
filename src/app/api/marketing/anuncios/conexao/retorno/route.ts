import { appDb } from '@/products/crm/server/core/db'
import { retornoLogin } from '@/products/marketing/server/anuncios/core'
import { appUrl } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Volta do login da Meta: guarda o token lacrado e leva de volta para escolher a conta. */
export async function GET(request: Request) {
  const u = new URL(request.url).searchParams
  const destino = new URL('/marketing/anuncios/campanhas', appUrl())
  if (u.get('error')) { destino.searchParams.set('conexao', 'cancelada'); return Response.redirect(destino, 302) }
  try {
    await retornoLogin(u.get('code'), u.get('state'), appUrl(), { db: appDb })
    destino.searchParams.set('conexao', 'escolher')
  } catch (error) {
    console.error(JSON.stringify({ scope: 'marketing', route: 'anuncios-retorno', message: (error as Error).message }))
    destino.searchParams.set('conexao', 'erro')
  }
  return Response.redirect(destino, 302)
}
