import { verificarDoSite } from '@/products/analytics/server/alertas'
import { comPropriedade, json } from '@/products/analytics/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { propriedade, dia? }: verifica os alertas do site agora (para ontem, ou o dia pedido) e grava os disparos. */
export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null) as { propriedade?: string; dia?: string } | null
  if (!corpo?.propriedade) return json(400, { erro: 'Escolha o site.' })
  return comPropriedade('alertas', corpo.propriedade, (db, id) => verificarDoSite(db, id, corpo.dia))
}
