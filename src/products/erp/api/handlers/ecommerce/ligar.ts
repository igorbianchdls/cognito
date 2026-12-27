import { NextResponse } from 'next/server'
import { ligarPorSku } from '../../../server/ecommerce/anuncios'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

/** Liga pelo SKU todos os anúncios que ainda não têm produto. */
export const POST = withErpHttp(async () => NextResponse.json(await ligarPorSku((await resolveErpApiAccess('erp.vendas.gerenciar')).tenantId)), { operation: 'POST /api/erp/ecommerce/anuncios/ligar' })
