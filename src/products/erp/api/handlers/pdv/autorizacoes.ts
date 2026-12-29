import { NextResponse } from 'next/server'
import { pedirAutorizacao } from '../../../server/pdv/eventos'
import { pedirAutorizacaoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv } from './http'

/** O operador pede ao supervisor. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await pedirAutorizacao(ctx, await parseErpBody(request, pedirAutorizacaoSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/autorizacoes' })
