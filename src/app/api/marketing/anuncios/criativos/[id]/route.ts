import { appDb } from '@/products/crm/server/core/db'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
import { excluirCriativo } from '@/products/marketing/server/anuncios/midia'
import { rota } from '@/products/marketing/server/http'

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  return rota('anuncios-criativo-excluir', quem => excluirCriativo(quem, /^[0-9a-f-]{36}$/.test(id) ? id : '00000000-0000-0000-0000-000000000000', d))
}
