import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { resultados } from '@/products/marketing/server/anuncios/otimizacao'
import { rota } from '@/products/marketing/server/http'

export function GET(request: Request) { return rota('anuncios-resultados', quem => resultados(quem, { dias: Number(new URL(request.url).searchParams.get('dias')) }, d)) }
