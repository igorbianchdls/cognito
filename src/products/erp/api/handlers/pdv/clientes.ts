import { NextResponse } from 'next/server'
import { buscarClientes, criarCliente } from '../../../server/pdv/catalogo'
import { clienteRapidoSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv } from './http'

export const GET = withErpHttp(async (request: Request) => NextResponse.json(await buscarClientes(await acessoPdv('erp.pdv.operar'), new URL(request.url).searchParams.get('busca') ?? '')), { operation: 'GET /api/erp/pdv/clientes' })
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar')
  return NextResponse.json(await criarCliente(ctx, await parseErpBody(request, clienteRapidoSchema)), { status: 201 })
}, { operation: 'POST /api/erp/pdv/clientes' })
