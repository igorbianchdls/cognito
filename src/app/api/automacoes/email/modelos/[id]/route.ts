import { appDb } from '@/products/crm/server/core/db'
import { excluirModelo } from '@/products/crm/server/automacoes/automacoes'
import { rota } from '@/products/crm/server/automacoes/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function DELETE(_: Request, ctx: { params: Promise<{ id: string }> }) { return rota('email-modelo-excluir', async quem => excluirModelo(quem, (await ctx.params).id, appDb)) }
