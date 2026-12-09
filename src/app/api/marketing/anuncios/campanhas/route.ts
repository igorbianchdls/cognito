import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { criarCampanha, listarCampanhas } from '@/products/marketing/server/anuncios/core'
import { corpo, rota } from '@/products/marketing/server/http'

/** GET ?dias=: campanhas com os números. POST: sem confirmar, a prévia com o gasto máximo; com confirmar e a chave, cria pausada. */
export function GET(request: Request) { return rota('anuncios-campanhas', quem => listarCampanhas(quem, { dias: Number(new URL(request.url).searchParams.get('dias')) }, d)) }
export function POST(request: Request) { return rota('anuncios-criar', async quem => criarCampanha(quem, await corpo(request), d)) }
