import { NextResponse } from 'next/server'
import { buscarProdutos } from '../../../server/pdv/catalogo'
import { withErpHttp } from '../../http/handler'
import { acessoPdv, numero } from './http'

export const GET = withErpHttp(async (request: Request) => {
  const p = new URL(request.url).searchParams
  return NextResponse.json(await buscarProdutos(await acessoPdv('erp.pdv.operar'), p.get('busca') ?? '', numero(p, 'cliente')))
}, { operation: 'GET /api/erp/pdv/produtos' })
