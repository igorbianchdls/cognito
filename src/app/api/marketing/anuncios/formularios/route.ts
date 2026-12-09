import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { listarFormularios, salvarFormulario } from '@/products/marketing/server/anuncios/leads'
import { corpo, rota } from '@/products/marketing/server/http'

/** GET: formulários ligados, os da página que dá para ligar e os últimos leads. POST: liga, desliga ou muda a etiqueta. */
export function GET() { return rota('anuncios-formularios', quem => listarFormularios(quem, d)) }
export function POST(request: Request) { return rota('anuncios-formulario', async quem => salvarFormulario(quem, await corpo(request), d)) }
