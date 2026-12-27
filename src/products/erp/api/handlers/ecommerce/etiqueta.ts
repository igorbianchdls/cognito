import { etiquetaDoPedido } from '../../../server/ecommerce/pedidos'
import { comErroDaLoja } from '../../../server/ecommerce/falhas'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { idDe, type ComId } from './http'

/** Etiqueta de transporte do canal, em PDF. */
export const GET = withErpHttp(async (_request: Request, context: ComId) => {
  const ctx = await resolveErpApiAccess('erp.vendas.visualizar'), id = await idDe(context)
  const pdf = await comErroDaLoja(() => etiquetaDoPedido(ctx.tenantId, id))
  return new Response(Buffer.from(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="etiqueta-${id}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
}, { operation: 'GET /api/erp/ecommerce/pedidos/[id]/etiqueta' })
