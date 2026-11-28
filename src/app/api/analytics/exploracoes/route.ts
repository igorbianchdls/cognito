import { comPropriedade, json } from '@/products/analytics/server/http'
import { previsaoCompra, segmentosSchema, sobreposicao } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { propriedade, tipo: sobreposicao (segmentos, dias) | previsao }: explorações do painel geral. */
export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null) as { propriedade?: string; tipo?: string; segmentos?: unknown; dias?: number } | null
  if (!corpo?.tipo) return json(400, { erro: 'Escolha a exploração.' })
  return comPropriedade('exploracao', corpo.propriedade ?? null, (db, id) => {
    if (corpo.tipo === 'previsao') return previsaoCompra(db, id)
    const dias = Math.min(400, Math.max(1, Number(corpo.dias) || 30)), ate = new Date()
    return sobreposicao(db, id, segmentosSchema.parse(corpo.segmentos), new Date(ate.getTime() - dias * 86400000), ate)
  })
}
