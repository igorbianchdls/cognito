import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { conectar, desconectar } from '@/products/marketing/server/anuncios/core'
import { appUrl, rota } from '@/products/marketing/server/http'

/** POST: começa a conexão (link de login da Meta, ou as contas de demonstração no modo simulado). DELETE: desconecta. */
export function POST() { return rota('anuncios-conectar', quem => conectar(quem, appUrl(), d)) }
export function DELETE() { return rota('anuncios-desconectar', quem => desconectar(quem, d)) }
