import { appDb } from '@/products/crm/server/core/db'
import { alcance } from '@/products/crm/server/automacoes/automacoes'
import { rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET: quantos do público dá para alcançar em cada canal. */
export function GET(_: Request, ctx: { params: Promise<{ id: string }> }) { return rota('publico-alcance', async quem => alcance(quem, (await ctx.params).id, appDb)) }
