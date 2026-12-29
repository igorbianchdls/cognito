import { NextResponse } from 'next/server'
import { finalizarVenda } from '../../../server/pdv/finalizar'
import { lerVenda, listarVendas } from '../../../server/pdv/vendas'
import { vendaPdvSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, numero } from './http'

export const GET = withErpHttp(async (request: Request) => {
  const p = new URL(request.url).searchParams
  return NextResponse.json(await listarVendas(await acessoPdv('erp.pdv.operar'), { turno: numero(p, 'turno'), busca: p.get('busca') ?? undefined, resolver: p.get('resolver') === '1', pagina: numero(p, 'pagina') }))
}, { operation: 'GET /api/erp/pdv/vendas' })
/** Finaliza a venda. A nota é pedida em seguida (vendas/[id]/nota), para o troco aparecer sem esperar a SEFAZ. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.operar', true), { id, repetida } = await finalizarVenda(ctx, await parseErpBody(request, vendaPdvSchema))
  return NextResponse.json(await lerVenda(ctx, id), { status: repetida ? 200 : 201 })
}, { operation: 'POST /api/erp/pdv/vendas' })
