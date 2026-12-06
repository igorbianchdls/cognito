import { withErpHttp } from '@/products/erp/api/http/handler'
import { z } from 'zod'
import { erpVersionSchema } from '@/products/erp/shared/erpTransport'
import { parseErpBody } from '@/products/erp/api/http/responses'
import { erpFailure, erpErrorResponse as erpFailureResponse } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'

import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { confirmErpSale } from '@/products/erp/server/core/repository'

/** Corpo aceito (também documenta a API v1). */
export const corpoConfirmar = z.object({values:z.object({expectedVersion:erpVersionSchema,motivo:z.string().max(1000).optional(),liberarCreditoMotivo:z.string().trim().min(3).max(500).optional()}).strict()}).strict()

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
    const action = await parseErpBody(request,corpoConfirmar)
    const result = await confirmErpSale({
      actorId: tenant.sharedUserId,
      expectedVersion: action.values.expectedVersion,
      saleId,
      tenantId: tenant.tenantId,
      creditOverrideReason: action.values.liberarCreditoMotivo,
    })

    return NextResponse.json(result)
  } catch (error) {
    return erpFailureResponse(error)
  }
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/vendas/[id]/confirmar","authentication":"session","maxBodyBytes":1048576})
