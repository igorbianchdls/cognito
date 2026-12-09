import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { alterarPublico } from '@/products/marketing/server/anuncios/publicos'
import { corpo, rota } from '@/products/marketing/server/http'

/** POST { acao: sincronizar | excluir } ou { auto_sync }. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return rota('anuncios-publico-alterar', async quem => alterarPublico(quem, id, await corpo(request), d))
}
