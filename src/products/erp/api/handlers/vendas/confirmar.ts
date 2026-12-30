import { withErpHttp } from '@/products/erp/api/http/handler'
import { z } from 'zod'
import { erpVersionSchema } from '@/products/erp/shared/erpTransport'
import { parseErpBody } from '@/products/erp/api/http/responses'
import { erpFailure, erpErrorResponse as erpFailureResponse } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'

import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { confirmErpSale } from '@/products/erp/server/core/repository'
import { emitInvoiceAfterConfirm } from '@/products/erp/server/vendas/autoInvoice'

/** Corpo aceito (também documenta a API v1). */
export const corpoConfirmar = z.object({values:z.object({expectedVersion:erpVersionSchema,motivo:z.string().max(1000).optional(),liberarCreditoMotivo:z.string().trim().min(3).max(500).optional(),entregarDepois:z.boolean().optional()}).strict()}).strict()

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
      entregarDepois: action.values.entregarDepois,
    })

    // Opção da empresa: emite a NF-e logo depois de confirmar; o resultado vai junto, sem desfazer a venda.
    const notaAutomatica = await emitInvoiceAfterConfirm(tenant.tenantId, tenant.sharedUserId, saleId).catch(() => null)
    return NextResponse.json(notaAutomatica ? { ...result, nota_automatica: notaAutomatica } : result)
  } catch (error) {
    return erpFailureResponse(error)
  }
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/vendas/[id]/confirmar","authentication":"session","maxBodyBytes":1048576})
