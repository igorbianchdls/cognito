import { withErpHttp } from '@/products/erp/api/http/handler'
import { erpFailure } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'

import { erpErrorResponse } from '@/products/erp/api/http/responses'
import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { listCompletedBankReconciliations } from '@/products/erp/server/servicos/ordensServicoRepository'

 async function handleGET(request: Request) {
  const tenant = await resolveErpAccess('erp.financeiro.visualizar')
  if (!tenant) return erpFailure('Acesso negado.', 403)
  const params = new URL(request.url).searchParams
  try { return NextResponse.json(await listCompletedBankReconciliations(tenant.tenantId, { page: Number(params.get('page') || 1), query: params.get('query') || '' })) }
  catch (error) { return erpErrorResponse(error) }
}

export const GET = withErpHttp(handleGET, {"operation":"GET /api/erp/conciliacao/concluidas","authentication":"session","maxBodyBytes":1048576})
