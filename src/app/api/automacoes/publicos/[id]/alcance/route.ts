import { appDb } from '@/products/crm/server/core/db'
import { alcance } from '@/products/automacoes/server/automacoes'
import { rota } from '@/products/automacoes/server/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: quantos do público dá para alcançar em cada canal. */
export function GET(_: Request, ctx: { params: Promise<{ id: string }> }) { return rota('publico-alcance', async quem => alcance(quem, (await ctx.params).id, appDb)) }
