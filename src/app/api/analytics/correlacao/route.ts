import { comPropriedade, json } from '@/products/analytics/server/http'
import { correlacaoFunil } from '@/products/analytics/server/motor'
import { funil } from '@/products/analytics/shared/consulta'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { propriedade, consulta: funil }: o que quem converte (ou desiste) faz a mais. */
export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null) as { propriedade?: string; consulta?: unknown } | null
  if (!corpo?.consulta) return json(400, { erro: 'Envie o funil.' })
  return comPropriedade('correlacao', corpo.propriedade ?? null, (db, id) => correlacaoFunil(db, funil.parse(corpo.consulta), id))
}
