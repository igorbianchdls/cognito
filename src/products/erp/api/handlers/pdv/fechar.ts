import { NextResponse } from 'next/server'
import { fecharTurno } from '../../../server/pdv/turnos'
import { fecharTurnoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

/** Fecha o turno com o que foi contado. O esperado só aparece depois. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await fecharTurno(ctx, await idDe(context), await parseErpBody(request, fecharTurnoSchema)))
}, { operation: 'POST /api/erp/pdv/turnos/[id]/fechar' })
