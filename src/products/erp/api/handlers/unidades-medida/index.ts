import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createUnit, listUnits } from '../../../server/cadastros/brandsUnits'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { withErpHttp } from '../../http/handler'

/** Corpo aceito ao criar unidade de medida. */
export const corpoCriar = z.object({ values: z.object({ nome: z.string().min(1).max(120), abreviacao: z.string().min(1).max(12), status: z.enum(['ativo', 'inativo']).optional() }).strict() }).strict()

async function handleGET(request: Request) {
  const access = await resolveErpApiAccess('erp.cadastros.visualizar'), params = new URL(request.url).searchParams
  return NextResponse.json(await listUnits(access.tenantId, {
    query: params.get('query') || '', status: params.get('filter.status') || '',
    page: Number(params.get('page') || 1), pageSize: Number(params.get('pageSize') || 50),
  }))
}
async function handlePOST(request: Request) {
  const access = await resolveErpApiAccess('erp.cadastros.gerenciar')
  const body = await parseErpBody(request, corpoCriar)
  return NextResponse.json(await createUnit(access.tenantId, access.sharedUserId, body.values), { status: 201 })
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/unidades-medida' })
export const POST = withErpHttp(handlePOST, { operation: 'POST /api/erp/unidades-medida' })
