import { NextResponse } from 'next/server'
import { lancarDiferenca } from '../../../server/pdv/turnos'
import { ajusteSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

/** Lança no financeiro a sobra ou a falta de dinheiro do turno fechado. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.supervisionar'), { categoria_id } = await parseErpBody(request, ajusteSchema)
  return NextResponse.json(await lancarDiferenca(ctx, await idDe(context), categoria_id))
}, { operation: 'POST /api/erp/pdv/turnos/[id]/diferenca' })
