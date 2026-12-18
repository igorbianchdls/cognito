import { appDb } from '@/products/crm/server/core/db'
import { salvarPasta } from '@/products/marketing/server/swipe/swipeRepository'
import { corpo, rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { acao: criar | renomear | excluir, id?, nome? }. */
export function POST(request: Request) { return rota('swipe-pasta', async quem => salvarPasta(quem, await corpo(request), { db: appDb })) }
