import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ACOES_PEDIDO, agirNoPedido } from '../../../server/ecommerce/pedidos'
import { comErroDaLoja } from '../../../server/ecommerce/falhas'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { idDe, type ComId } from './http'

const corpoAcao = z.object({ acao: z.enum(ACOES_PEDIDO) }).strict()
/** Tenta de novo, deixa de importar, dá o aviso por conferido ou envia a nota outra vez. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar'), { acao } = await parseErpBody(request, corpoAcao), id = await idDe(context)
  return NextResponse.json(await comErroDaLoja(() => agirNoPedido(ctx.tenantId, ctx.sharedUserId, id, acao)))
}, { operation: 'POST /api/erp/ecommerce/pedidos/[id]' })
