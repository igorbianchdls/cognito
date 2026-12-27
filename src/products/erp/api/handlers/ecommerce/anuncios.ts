import { NextResponse } from 'next/server'
import { listarAnuncios, publicarBody, publicarProduto } from '../../../server/ecommerce/anuncios'
import { comErroDaLoja } from '../../../server/ecommerce/falhas'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { filtrosDe } from './http'

export const GET = withErpHttp(async (request: Request) => NextResponse.json(await listarAnuncios((await resolveErpApiAccess('erp.vendas.visualizar')).tenantId, filtrosDe(request))), { operation: 'GET /api/erp/ecommerce/anuncios' })
/** Cria o produto do ERP na loja. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar'), corpo = await parseErpBody(request, publicarBody)
  return NextResponse.json(await comErroDaLoja(() => publicarProduto(ctx.tenantId, corpo)), { status: 201 })
}, { operation: 'POST /api/erp/ecommerce/anuncios' })
