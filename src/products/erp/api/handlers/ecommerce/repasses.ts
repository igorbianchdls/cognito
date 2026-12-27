import { NextResponse } from 'next/server'
import { listarRepasses, receberBody, receberRepasses } from '../../../server/ecommerce/repasses'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { filtrosDe } from './http'

export const GET = withErpHttp(async (request: Request) => NextResponse.json(await listarRepasses((await resolveErpApiAccess('erp.vendas.visualizar')).tenantId, filtrosDe(request))), { operation: 'GET /api/erp/ecommerce/repasses' })
/** Baixa as contas a receber dos pedidos escolhidos, com a tarifa da loja como taxa. */
export const POST = withErpHttp(async (request: Request) => {
  await resolveErpApiAccess('erp.vendas.gerenciar')
  const ctx = await resolveErpApiAccess('erp.financeiro.gerenciar')
  return NextResponse.json(await receberRepasses(ctx.tenantId, ctx.sharedUserId, await parseErpBody(request, receberBody)))
}, { operation: 'POST /api/erp/ecommerce/repasses' })
