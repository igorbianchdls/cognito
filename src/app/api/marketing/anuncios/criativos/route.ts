import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { listarCriativos, salvarCriativo } from '@/products/marketing/server/anuncios/midia'
import { corpo, rota } from '@/products/marketing/server/http'

/** GET: biblioteca de criativos com desempenho. POST: cria ou altera (com id). */
export function GET() { return rota('anuncios-criativos', quem => listarCriativos(quem, d)) }
export function POST(request: Request) { return rota('anuncios-criativo', async quem => salvarCriativo(quem, await corpo(request), d)) }
