import { z } from 'zod'
import { withErpHttp } from '@/products/erp/api/http/handler'
import { erpFailure, erpErrorResponse as erpFailureResponse } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'

import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { cancelErpPurchase } from '@/products/erp/server/core/repository'

/** Corpo opcional (também documenta a API v1). */
export const corpoCancelarCompra = z.object({ values: z.object({ somenteRestante: z.boolean().optional().describe('true cancela só o que ainda não chegou (CP-32).') }).passthrough() }).passthrough()

type RouteContext = {
  params: Promise<{ id: string }>
}

 async function handlePOST(request: Request, context: RouteContext) {
  const { id } = await context.params
  const purchaseId = Number(id)
  if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
    return erpFailure('Compra inválida.', 400)
  }

  const tenant = await resolveErpAccess('erp.compras.gerenciar')
  if (!tenant) {
    return erpFailure('Acesso negado.', 403)
  }

  try {
    const texto = await request.text()
    let corpo: unknown = { values: {} }
    try { if (texto.trim()) corpo = JSON.parse(texto) } catch { return erpFailure('Corpo inválido.', 400) }
    const lido = corpoCancelarCompra.safeParse(corpo)
    if (!lido.success) return erpFailure('Corpo inválido.', 400)
    const result = await cancelErpPurchase({
      somenteRestante: lido.data.values.somenteRestante,
      actorId: tenant.sharedUserId,
      id: purchaseId,
      tenantId: tenant.tenantId,
    })

    return NextResponse.json(result)
  } catch (error) {
    return erpFailureResponse(error)
  }
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/compras/[id]/cancelar","authentication":"session","maxBodyBytes":1048576})
