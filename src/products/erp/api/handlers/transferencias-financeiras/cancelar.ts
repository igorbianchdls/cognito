import { NextResponse } from 'next/server'
import { z } from 'zod'

import { resolveErpApiAccess } from '@/products/erp/api/http/access'
import { withErpHttp } from '@/products/erp/api/http/handler'
import { parseErpBody } from '@/products/erp/api/http/responses'
import { cancelTransfer } from '@/products/erp/server/financeiro/transfers'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

/** Corpo aceito (também documenta a API v1). */
export const corpoCancelarTransferencia = z.object({ motivo: z.string().trim().min(3).max(300) }).strict()

async function handlePOST(request: Request, context: { params: Promise<{ id: string }> }) {
  const access = await resolveErpApiAccess('erp.financeiro.gerenciar')
  const id = Number((await context.params).id)
  if (!Number.isInteger(id) || id <= 0) throw new ErpDomainError('NOT_FOUND', 'Transferência não encontrada.', 404)
  const { motivo } = await parseErpBody(request, corpoCancelarTransferencia)
  return NextResponse.json({ record: await cancelTransfer({ tenantId: access.tenantId, actorId: access.sharedUserId, id, reason: motivo }) })
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/transferencias-financeiras/[id]/cancelar","authentication":"session","maxBodyBytes":1048576})
