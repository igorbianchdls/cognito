import { comPropriedade } from '@/products/analytics/server/http'
import { erros, errosPorDia } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET ?propriedade&dias=7: os erros do site agrupados (mensagem e arquivo), com pessoas afetadas e por dia. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const dias = Math.min(90, Math.max(1, Number(q.get('dias') ?? 7) || 7)), ate = new Date(), de = new Date(ate.getTime() - dias * 86400000)
  return comPropriedade('erros', q.get('propriedade'), async (db, id) => ({ erros: await erros(db, id, de, ate), por_dia: await errosPorDia(db, id, de, ate) }))
}
