import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { listarRegras, salvarRegra } from '@/products/marketing/server/anuncios/otimizacao'
import { corpo, rota } from '@/products/marketing/server/http'

export function GET() { return rota('anuncios-regras', quem => listarRegras(quem, d)) }
export function POST(request: Request) { return rota('anuncios-regra', async quem => salvarRegra(quem, await corpo(request), d)) }
