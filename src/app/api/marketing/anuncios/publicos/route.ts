import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { criarPublico, listarPublicos } from '@/products/marketing/server/anuncios/publicos'
import { corpo, rota } from '@/products/marketing/server/http'

/** GET: públicos de anúncio e os públicos do CRM. POST: cria personalizado (de um público do CRM) ou semelhante. */
export function GET() { return rota('anuncios-publicos', quem => listarPublicos(quem, d)) }
export function POST(request: Request) { return rota('anuncios-publico', async quem => criarPublico(quem, await corpo(request), d)) }
