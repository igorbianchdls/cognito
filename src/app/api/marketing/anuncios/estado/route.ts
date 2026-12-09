import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { estado } from '@/products/marketing/server/anuncios/core'
import { rota } from '@/products/marketing/server/http'

/** GET: modo (simulado até a Meta liberar), conexão, papel da pessoa e limite de gasto (só dono e administrador). */
export function GET() { return rota('anuncios-estado', quem => estado(quem, d)) }
