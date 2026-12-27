import { NextResponse } from 'next/server'
import { pedirSincronizacao } from '../../../server/ecommerce/canais'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { idDe, type ComId } from './http'

export const POST = withErpHttp(async (_request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar')
  return NextResponse.json(await pedirSincronizacao(ctx.tenantId, await idDe(context)))
}, { operation: 'POST /api/erp/ecommerce/canais/[id]/sincronizar' })
