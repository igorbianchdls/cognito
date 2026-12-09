import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { historico } from '@/products/marketing/server/anuncios/core'
import { rota } from '@/products/marketing/server/http'

/** GET: quem criou, ativou, pausou e mudou orçamento (os valores só para dono e administrador). */
export function GET() { return rota('anuncios-historico', quem => historico(quem, d)) }
