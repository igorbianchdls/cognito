import { NextResponse } from 'next/server'
import { cancelarVendaPdv } from '../../../server/pdv/desfazer'
import { cancelarVendaSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

/** Cancela a nota, devolve o dinheiro pelo turno aberto e volta o estoque. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await cancelarVendaPdv(ctx, await idDe(context), await parseErpBody(request, cancelarVendaSchema)))
}, { operation: 'POST /api/erp/pdv/vendas/[id]/cancelar' })
