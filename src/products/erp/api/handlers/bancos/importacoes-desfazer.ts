import { NextResponse } from 'next/server'

import { resolveErpApiAccess } from '@/products/erp/api/http/access'
import { withErpHttp } from '@/products/erp/api/http/handler'
import { undoBankImport } from '@/products/erp/server/financeiro/bankImportRepository'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

async function handlePOST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const access = await resolveErpApiAccess('erp.financeiro.gerenciar')
  const importId = Number((await context.params).id)
  if (!Number.isInteger(importId) || importId <= 0) throw new ErpDomainError('NOT_FOUND', 'Importação não encontrada.', 404)
  return NextResponse.json(await undoBankImport({ tenantId: access.tenantId, actorId: access.sharedUserId, importId }))
}

export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/bancos/importacoes/[id]/desfazer","authentication":"session","maxBodyBytes":1048576})
