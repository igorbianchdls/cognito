import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { fontes } from '@/products/marketing/server/anuncios/midia'
import { rota } from '@/products/marketing/server/http'

/** GET: imagens e vídeos do Drive (inclui as exportações do Editor) e vídeos gerados, para virar criativo. */
export function GET() { return rota('anuncios-fontes', quem => fontes(quem, d)) }
