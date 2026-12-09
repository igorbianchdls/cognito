import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { buscar } from '@/products/marketing/server/anuncios/core'
import { rota } from '@/products/marketing/server/http'

/** GET ?tipo=locais|interesses&q=…: cidades, estados e interesses para o público. */
export function GET(request: Request) {
  const u = new URL(request.url).searchParams
  return rota('anuncios-buscar', quem => buscar(quem, u.get('tipo') === 'interesses' ? 'interesses' : 'locais', u.get('q') ?? '', d))
}
