import { cupomDaVenda } from '../../../server/pdv/nota'
import { withErpHttp } from '../../http/handler'
import { acessoPdv, idDe, type ComId } from './http'

/** DANFE da NFC-e, para imprimir. */
export const GET = withErpHttp(async (_request: Request, context: ComId) => {
  const arquivo = await cupomDaVenda(await acessoPdv('erp.pdv.operar'), await idDe(context))
  return new Response(Buffer.from(arquivo.bytes), { headers: { 'Content-Type': arquivo.contentType, 'Content-Disposition': `inline; filename="${arquivo.name}"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
}, { operation: 'GET /api/erp/pdv/vendas/[id]/cupom' })
