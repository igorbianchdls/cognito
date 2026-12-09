import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { escolher } from '@/products/marketing/server/anuncios/core'
import { corpo, rota } from '@/products/marketing/server/http'

/** POST { conta_id, pagina_id, pixel_id? }: a conta de anúncios, a página (com o Instagram dela) e o pixel. */
export function POST(request: Request) { return rota('anuncios-escolher', async quem => escolher(quem, await corpo(request), d)) }
