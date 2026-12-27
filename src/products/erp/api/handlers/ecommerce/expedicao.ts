import { NextResponse } from 'next/server'
import { listarExpedicao } from '../../../server/ecommerce/expedicao'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { filtrosDe } from './http'

export const GET = withErpHttp(async (request: Request) => NextResponse.json(await listarExpedicao((await resolveErpApiAccess('erp.vendas.visualizar')).tenantId, filtrosDe(request))), { operation: 'GET /api/erp/ecommerce/expedicao' })
