import { NextResponse } from 'next/server'
import { listarPedidos } from '../../../server/ecommerce/pedidos'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { filtrosDe } from './http'

export const GET = withErpHttp(async (request: Request) => NextResponse.json(await listarPedidos((await resolveErpApiAccess('erp.vendas.visualizar')).tenantId, filtrosDe(request))), { operation: 'GET /api/erp/ecommerce/pedidos' })
