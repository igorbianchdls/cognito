import { NextResponse } from 'next/server'
import { emitirNotaDaVenda } from '../../../server/pdv/nota'
import { withErpHttp } from '../../http/handler'
import { acessoPdv, idDe, type ComId } from './http'

/** Emite a NFC-e, ou consulta e reenvia a que ficou sem resposta. */
export const POST = withErpHttp(async (_request: Request, context: ComId) => NextResponse.json(await emitirNotaDaVenda(await acessoPdv('erp.pdv.operar'), await idDe(context))), { operation: 'POST /api/erp/pdv/vendas/[id]/nota' })
