import { withErpHttp } from '@/products/erp/api/http/handler'
import { z } from 'zod'
import { erpVersionSchema } from '@/products/erp/shared/erpTransport'
import { parseErpBody } from '@/products/erp/api/http/responses'
import { erpFailure, erpErrorResponse as erpFailureResponse } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'

import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { cancelErpSale } from '@/products/erp/server/core/repository'

/** Corpo aceito (também documenta a API v1). */
export const corpoCancelar = z.object({values:z.object({expectedVersion:erpVersionSchema,motivo:z.string().max(1000).optional(),somenteRestante:z.boolean().optional().describe('true cancela só o que ainda não foi entregue (VD-45).')}).strict()}).strict()

type RouteContext = {
  params: Promise<{ id: string }>
}

 async function handlePOST(request: Request, context: RouteContext) {
  const { id } = await context.params
  const saleId = Number(id)
  if (!Number.isInteger(saleId) || saleId <= 0) {
    return erpFailure('Venda inválida.', 400)
  }

  const tenant = await resolveErpAccess('erp.vendas.gerenciar')
  if (!tenant) {
    return erpFailure('Acesso negado.', 403)
  }

  try {
    const action = await parseErpBody(request,corpoCancelar)
    const body = action
    const result = await cancelErpSale({
      actorId: tenant.sharedUserId,
      expectedVersion: action.values.expectedVersion,
      id: saleId,
      reason: typeof body.values?.motivo === 'string' ? body.values.motivo : null,
      somenteRestante: action.values.somenteRestante,
      tenantId: tenant.tenantId,
    })

    return NextResponse.json(result)
  } catch (error) {
    return erpFailureResponse(error)
  }
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/vendas/[id]/cancelar","authentication":"session","maxBodyBytes":1048576})
