import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createCostCenter, listCostCenters } from '../../../server/cadastros/costCenters'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { withErpHttp } from '../../http/handler'

/** Corpo aceito ao criar um centro de custo. */
export const corpoCriar = z.object({ values: z.object({ nome: z.string().min(1).max(200), codigo: z.string().max(60).optional(), status: z.enum(['ativo', 'inativo']).optional() }).strict() }).strict()

async function handleGET(request: Request) {
  const access = await resolveErpApiAccess('erp.cadastros.visualizar'), params = new URL(request.url).searchParams
  return NextResponse.json(await listCostCenters(access.tenantId, {
    query: params.get('query') || '', status: params.get('filter.status') || '', kpi: params.get('filter.kpi') || '',
    page: Number(params.get('page') || 1), pageSize: Number(params.get('pageSize') || 50),
  }))
}
async function handlePOST(request: Request) {
  const access = await resolveErpApiAccess('erp.cadastros.gerenciar')
  const body = await parseErpBody(request, corpoCriar)
  return NextResponse.json(await createCostCenter(access.tenantId, access.sharedUserId, body.values), { status: 201 })
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/centros-custo' })
export const POST = withErpHttp(handlePOST, { operation: 'POST /api/erp/centros-custo' })
