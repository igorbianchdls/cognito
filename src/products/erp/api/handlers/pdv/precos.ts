import { NextResponse } from 'next/server'
import { cotar } from '../../../server/pdv/catalogo'
import { precosSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv } from './http'

/** Preço de agora de cada item do carrinho: muda com a quantidade, o cliente ou o cadastro. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await cotar(ctx, await parseErpBody(request, precosSchema)))
}, { operation: 'POST /api/erp/pdv/precos' })
