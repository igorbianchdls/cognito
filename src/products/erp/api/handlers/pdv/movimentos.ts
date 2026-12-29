import { NextResponse } from 'next/server'
import { movimentar } from '../../../server/pdv/turnos'
import { movimentoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { readErpIdempotencyKey } from '../../../shared/erpTransport'
import { acessoPdv } from './http'

/** Sangria (gaveta para o cofre) ou suprimento (cofre para a gaveta). */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar'), chave = readErpIdempotencyKey(request.headers, true)!
  return NextResponse.json(await movimentar(ctx, chave, await parseErpBody(request, movimentoSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/movimentos' })
