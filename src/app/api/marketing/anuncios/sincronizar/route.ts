import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { sincronizarAgora } from '@/products/marketing/server/anuncios/core'
import { rota } from '@/products/marketing/server/http'

/** POST: busca agora os números dos últimos 30 dias. */
export function POST() { return rota('anuncios-sincronizar', quem => sincronizarAgora(quem, d)) }
