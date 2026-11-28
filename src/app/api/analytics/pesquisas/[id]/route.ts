import { contexto, responder } from '@/products/analytics/server/http'
import { resultadoPesquisa } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: os resultados da pesquisa (NPS, escalas, escolhas e textos). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  const { id } = await params
  return responder('pesquisa', ctx, db => resultadoPesquisa(db, /^[0-9a-f-]{36}$/i.test(id) ? id : '00000000-0000-0000-0000-000000000000'))
}
