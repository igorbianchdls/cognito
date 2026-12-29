import { NextResponse } from 'next/server'
import { lerVenda } from '../../../server/pdv/vendas'
import { withErpHttp } from '../../http/handler'
import { acessoPdv, idDe, type ComId } from './http'

export const GET = withErpHttp(async (_request: Request, context: ComId) => NextResponse.json(await lerVenda(await acessoPdv('erp.pdv.operar'), await idDe(context))), { operation: 'GET /api/erp/pdv/vendas/[id]' })
