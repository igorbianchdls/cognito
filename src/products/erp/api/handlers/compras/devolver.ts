import { z } from 'zod'
import { withErpHttp } from '../../http/handler'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { returnErpPurchase } from '../../../server/core/repository'
import { erpIdempotencyKeySchema, erpVersionSchema } from '../../../shared/erpTransport'

/** Corpo aceito (também documenta a API v1). */
export const corpoDevolver = z.object({ expectedVersion: erpVersionSchema, motivo: z.string().trim().min(3).max(1000),
  /** Só parte do que chegou (CP-40). Sem itens, volta tudo o que foi recebido. */
  itens: z.array(z.object({ item_id: z.coerce.number().int().positive(), quantidade: z.number().positive().max(1e9) }).strict()).min(1).max(200).optional() }).strict()

export const POST = withErpHttp(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const access = await resolveErpApiAccess('erp.compras.gerenciar')
  await resolveErpApiAccess('erp.financeiro.gerenciar')
  await resolveErpApiAccess('erp.estoque.movimentar')
  const id = z.coerce.number().int().positive().safe().parse((await context.params).id)
  const body = await parseErpBody(request, corpoDevolver)
  return Response.json(await returnErpPurchase({ tenantId: access.tenantId, actorId: access.sharedUserId, id, ...body, idempotencyKey: erpIdempotencyKeySchema.parse(request.headers.get('Idempotency-Key')) }))
}, { operation: 'POST /api/erp/compras/[id]/devolver' })
