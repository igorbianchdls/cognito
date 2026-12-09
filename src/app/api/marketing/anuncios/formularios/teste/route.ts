import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { leadDeTeste } from '@/products/marketing/server/anuncios/leads'
import { corpo, rota } from '@/products/marketing/server/http'

/** POST { id }: lead de exemplo (só no modo simulado). */
export function POST(request: Request) { return rota('anuncios-lead-teste', async quem => leadDeTeste(quem, await corpo(request), d)) }
