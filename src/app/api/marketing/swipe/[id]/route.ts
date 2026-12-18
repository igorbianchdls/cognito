import { appDb } from '@/products/crm/server/core/db'
import { atualizarAnuncio, excluirAnuncio, obterAnuncio } from '@/products/marketing/server/swipe/swipeRepository'
import { corpo, rota } from '@/products/marketing/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const d = { db: appDb }
type Ctx = { params: Promise<{ id: string }> }

export async function GET(_r: Request, ctx: Ctx) { const { id } = await ctx.params; return rota('swipe-anuncio', quem => obterAnuncio(quem, id, d)) }
export async function PATCH(request: Request, ctx: Ctx) { const { id } = await ctx.params; return rota('swipe-alterar', async quem => atualizarAnuncio(quem, id, await corpo(request), d)) }
export async function DELETE(_r: Request, ctx: Ctx) { const { id } = await ctx.params; return rota('swipe-excluir', quem => excluirAnuncio(quem, id, d)) }
