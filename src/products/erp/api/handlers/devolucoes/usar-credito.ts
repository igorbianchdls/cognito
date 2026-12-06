import { NextResponse } from 'next/server'
import { z } from 'zod'
// Server function (not a React hook), aliased so the hooks lint rule does not misread it.
import { useCustomerCredit as applyCustomerCredit } from '../../../server/vendas/returnsRepository'
import { creditUseSchema } from '../../../shared/commercialPolicyContracts'
import { readErpIdempotencyKey } from '../../../shared/erpTransport'
import { ErpDomainError } from '../../../shared/erpErrors'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { withErpHttp } from '../../http/handler'

/** Corpo aceito (também documenta a API v1). */
export const corpoUsarCredito = z.object({ values: creditUseSchema }).strict()

type Context = { params: Promise<{ id: string }> }
// Usa o crédito da devolução numa parcela a receber do mesmo cliente (baixa sem dinheiro).
async function handlePOST(request: Request, context: Context) {
  const access = await resolveErpApiAccess('erp.financeiro.baixar')
  const returnId = Number((await context.params).id)
  if (!Number.isInteger(returnId) || returnId <= 0) throw new ErpDomainError('NOT_FOUND', 'Devolução não encontrada.', 404)
  const key = readErpIdempotencyKey(request.headers, true)!
  const body = await parseErpBody(request, corpoUsarCredito)
  return NextResponse.json(await applyCustomerCredit({ tenantId: access.tenantId, actorId: access.sharedUserId, returnId, idempotencyKey: key, values: body.values }))
}
export const POST = withErpHttp(handlePOST, { operation: 'POST /api/erp/devolucoes/[id]/usar-credito' })
