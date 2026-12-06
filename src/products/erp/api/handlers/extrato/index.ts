import { NextResponse } from 'next/server'
import { listStatement } from '../../../server/financeiro/statement'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

/** Extrato de movimentações: parcelas a receber e a pagar do período, com saldo acumulado e cartões. */
async function handleGET(request: Request) {
  const access = await resolveErpApiAccess('erp.financeiro.visualizar'), params = new URL(request.url).searchParams
  const filters = Object.fromEntries([...params].filter(([key]) => key.startsWith('filter.')).map(([key, value]) => [key.slice('filter.'.length), value]))
  return NextResponse.json(await listStatement(access.tenantId, { query: params.get('query') || '', filters, page: Number(params.get('page') || 1), pageSize: Number(params.get('pageSize') || 50) }))
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/extrato' })
