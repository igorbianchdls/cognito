import { NextResponse } from 'next/server'
import { decidirAutorizacao, listarEventos } from '../../../server/pdv/eventos'
import { ErpDomainError } from '../../../shared/erpErrors'
import { decidirSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

/** A tela do caixa consulta enquanto espera. */
export const GET = withErpHttp(async (_request: Request, context: ComId) => {
  const { registros: [pedido] } = await listarEventos(await acessoPdv('erp.pdv.operar'), { id: await idDe(context) })
  if (!pedido) throw new ErpDomainError('NOT_FOUND', 'Pedido não encontrado.', 404)
  return NextResponse.json(pedido)
}, { operation: 'GET /api/erp/pdv/autorizacoes/[id]' })
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.supervisionar'), { autorizar } = await parseErpBody(request, decidirSchema)
  return NextResponse.json(await decidirAutorizacao(ctx, await idDe(context), autorizar))
}, { operation: 'POST /api/erp/pdv/autorizacoes/[id]' })
