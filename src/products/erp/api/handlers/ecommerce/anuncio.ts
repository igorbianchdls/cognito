import { NextResponse } from 'next/server'
import { alterarAnuncio, anuncioBody } from '../../../server/ecommerce/anuncios'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { idDe, type ComId } from './http'

/** Liga (ou desliga) o anúncio a um produto e define um preço só dele. */
export const PATCH = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar')
  return NextResponse.json(await alterarAnuncio(ctx.tenantId, await idDe(context), await parseErpBody(request, anuncioBody)))
}, { operation: 'PATCH /api/erp/ecommerce/anuncios/[id]' })
