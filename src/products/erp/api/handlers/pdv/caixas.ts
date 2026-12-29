import { NextResponse } from 'next/server'
import { criarCaixa, listarCaixas } from '../../../server/pdv/caixas'
import { caixaCriarSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv } from './http'

export const GET = withErpHttp(async () => NextResponse.json(await listarCaixas(await acessoPdv('erp.pdv.operar'))), { operation: 'GET /api/erp/pdv/caixas' })
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.supervisionar')
  return NextResponse.json(await criarCaixa(ctx, await parseErpBody(request, caixaCriarSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/caixas' })
