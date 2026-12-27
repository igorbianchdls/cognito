import { NextResponse } from 'next/server'
import { z } from 'zod'
import { alterarCanal, desconectarCanal } from '../../../server/ecommerce/canais'
import { canalConfiguracaoSchema } from '../../../shared/ecommerce'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { idDe, type ComId } from './http'

const alterar = z.object({ nome: z.string().trim().min(1).max(120).optional(), pausado: z.boolean().optional(), configuracao: canalConfiguracaoSchema.optional() }).strict()
export const PATCH = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.configuracoes.gerenciar')
  return NextResponse.json(await alterarCanal(ctx.tenantId, ctx.sharedUserId, await idDe(context), await parseErpBody(request, alterar)))
}, { operation: 'PATCH /api/erp/ecommerce/canais/[id]' })
export const DELETE = withErpHttp(async (_request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.configuracoes.gerenciar')
  return NextResponse.json(await desconectarCanal(ctx.tenantId, ctx.sharedUserId, await idDe(context)))
}, { operation: 'DELETE /api/erp/ecommerce/canais/[id]' })
