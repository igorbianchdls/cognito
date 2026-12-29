import { NextResponse } from 'next/server'
import { devolverVendaPdv } from '../../../server/pdv/desfazer'
import { devolverVendaSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { readErpIdempotencyKey } from '../../../shared/erpTransport'
import { acessoPdv, idDe, type ComId } from './http'

/** Devolve parte dos itens. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.operar'), chave = readErpIdempotencyKey(request.headers, true)!
  return NextResponse.json(await devolverVendaPdv(ctx, await idDe(context), chave, await parseErpBody(request, devolverVendaSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/vendas/[id]/devolver' })
