import { NextResponse } from 'next/server'
import { lerTurno } from '../../../server/pdv/turnos'
import { withErpHttp } from '../../http/handler'
import { acessoPdv, idDe, type ComId } from './http'

export const GET = withErpHttp(async (_request: Request, context: ComId) => NextResponse.json(await lerTurno(await acessoPdv('erp.pdv.operar'), await idDe(context))), { operation: 'GET /api/erp/pdv/turnos/[id]' })
