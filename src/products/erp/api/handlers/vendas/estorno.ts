import { NextResponse } from 'next/server'
import { confirmarEstornoExterno } from '../../../server/vendas/estornoExterno'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

/** Confirma que o dinheiro já foi devolvido na maquininha ou no banco. */
export const POST = withErpHttp(async (_request: Request, context: { params: Promise<{ id: string }> }) => {
  const ctx = await resolveErpApiAccess('erp.financeiro.estornar')
  return NextResponse.json(await confirmarEstornoExterno(ctx.tenantId, ctx.sharedUserId, Number((await context.params).id)))
}, { operation: 'POST /api/erp/vendas/estornos/[id]' })
