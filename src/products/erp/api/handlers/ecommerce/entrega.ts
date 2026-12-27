import { NextResponse } from 'next/server'
import { entregaBody, mudarEntrega } from '../../../server/ecommerce/expedicao'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { idDe, type ComId } from './http'

/** Separada, despachada, entregue ou retirada, com o rastreio (id: venda). */
export const PATCH = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar')
  return NextResponse.json(await mudarEntrega(ctx.tenantId, ctx.sharedUserId, await idDe(context), await parseErpBody(request, entregaBody)))
}, { operation: 'PATCH /api/erp/ecommerce/expedicao/[id]' })
