import { NextResponse } from 'next/server'
import { commissionReport } from '../../../server/vendas/commercialRepository'
import { commissionReportSchema } from '../../../shared/commercialPolicyContracts'
import { erpToday } from '../../../server/core/businessDate'
import { ErpDomainError } from '../../../shared/erpErrors'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

// Relatório de comissões: valor, liberado, pago e a pagar por vendedor e por item de venda.
async function handleGET(request: Request) {
  const access = await resolveErpApiAccess('erp.vendas.visualizar'), params = new URL(request.url).searchParams
  // Sem período, o mês atual até hoje; com uma data só, a outra ponta segue a mesma ideia.
  const fim = params.get('fim') || (params.get('inicio') && params.get('inicio')! > erpToday() ? params.get('inicio')! : erpToday())
  const inicio = params.get('inicio') || `${fim.slice(0, 7)}-01`
  const parsed = commissionReportSchema.safeParse({
    inicio, fim,
    ...(params.get('vendedor_id') ? { vendedor_id: Number(params.get('vendedor_id')) } : {}),
    pagina: Number(params.get('page') || 1), por_pagina: Number(params.get('pageSize') || 50),
  })
  if (!parsed.success) throw new ErpDomainError('VALIDATION_ERROR', 'Informe início e fim no formato AAAA-MM-DD.', 422, parsed.error.flatten())
  return NextResponse.json({ ...await commissionReport(access.tenantId, parsed.data), periodo: { inicio, fim } })
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/comissoes' })
