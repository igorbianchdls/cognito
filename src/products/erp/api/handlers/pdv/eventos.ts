import { NextResponse } from 'next/server'
import { listarEventos, registrarAcao } from '../../../server/pdv/eventos'
import { registrarEventoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, numero } from './http'

/** Histórico do caixa e pedidos de autorização. */
export const GET = withErpHttp(async (request: Request) => {
  const p = new URL(request.url).searchParams, tipo = p.get('tipo')
  return NextResponse.json(await listarEventos(await acessoPdv('erp.pdv.operar'), { aguardando: p.get('aguardando') === '1', tipo: tipo && /^[a-z_]{1,40}$/.test(tipo) ? tipo : undefined, pagina: numero(p, 'pagina') }))
}, { operation: 'GET /api/erp/pdv/eventos' })
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await registrarAcao(ctx, await parseErpBody(request, registrarEventoSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/eventos' })
