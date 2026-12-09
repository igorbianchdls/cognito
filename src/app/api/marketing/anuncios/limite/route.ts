import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { salvarLimite } from '@/products/marketing/server/anuncios/core'
import { corpo, rota } from '@/products/marketing/server/http'

/** PUT { limite_diario }: o teto de gasto por dia da empresa (soma das campanhas ativas). */
export function PUT(request: Request) { return rota('anuncios-limite', async quem => salvarLimite(quem, await corpo(request), d)) }
