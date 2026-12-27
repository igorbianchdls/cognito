import { appDb } from '@/products/crm/server/core/db'
import { enviarTeste } from '@/products/crm/server/automacoes/automacoes'
import { corpo, rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST { email }: envia o modelo para o remetente (ou o "responder para"), para conferir. */
export function POST(request: Request, ctx: { params: Promise<{ id: string }> }) { return rota('email-modelo-teste', async quem => enviarTeste(quem, (await ctx.params).id, await corpo(request), appDb)) }
