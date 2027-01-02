import { NextResponse } from 'next/server'

import { reopenCardInvoice } from '../../../server/financeiro/corporateCardsRepository'
import { ErpDomainError } from '../../../shared/erpErrors'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

// Reabre a fatura: exclui a conta a pagar dela e solta as compras para correção.
async function handlePOST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const access = await resolveErpApiAccess('erp.financeiro.gerenciar')
  const id = Number((await context.params).id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErpDomainError('NOT_FOUND', 'Fatura não encontrada.', 404)
  return NextResponse.json(await reopenCardInvoice(access.tenantId, access.sharedUserId, id))
}

export const POST = withErpHttp(handlePOST, { operation: 'POST /api/erp/cartoes-corporativos/faturas/[id]/reabrir', authentication: 'session', maxBodyBytes: 65536 })
