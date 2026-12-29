import { NextResponse } from 'next/server'
import { abrirTurno, listarTurnos } from '../../../server/pdv/turnos'
import { abrirTurnoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, numero } from './http'

export const GET = withErpHttp(async (request: Request) => {
  const p = new URL(request.url).searchParams, situacao = p.get('situacao')
  return NextResponse.json(await listarTurnos(await acessoPdv('erp.pdv.operar'), { situacao: situacao === 'aberto' || situacao === 'fechado' ? situacao : undefined, caixa: numero(p, 'caixa'), pagina: numero(p, 'pagina') }))
}, { operation: 'GET /api/erp/pdv/turnos' })
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar', true)
  return NextResponse.json(await abrirTurno(ctx, await parseErpBody(request, abrirTurnoSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/turnos' })
