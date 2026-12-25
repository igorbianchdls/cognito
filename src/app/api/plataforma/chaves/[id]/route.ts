import { contexto, erroParaResposta, json } from '@/products/plataforma/server/http'
import { revogarChave } from '@/products/plataforma/server/chaves'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Revoga (para de funcionar na hora; fica na lista como revogada). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await contexto()
  if (ctx instanceof Response) return ctx
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json(400, { erro: 'Chave inválida.' })
  try { return json(200, await revogarChave(ctx, id)) } catch (error) { return erroParaResposta('chaves-revogar', error) }
}
