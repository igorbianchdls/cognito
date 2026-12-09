import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { alterarCampanha } from '@/products/marketing/server/anuncios/core'
import { corpo, rota } from '@/products/marketing/server/http'

/** POST { acao: pausar | ativar | orcamento | arquivar, orcamento_diario?, confirmar?, chave? }. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return rota('anuncios-alterar', async quem => alterarCampanha(quem, /^[0-9a-f-]{36}$/.test(id) ? id : '00000000-0000-0000-0000-000000000000', await corpo(request), d))
}
