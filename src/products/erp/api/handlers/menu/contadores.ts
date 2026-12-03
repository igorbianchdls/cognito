import { NextResponse } from 'next/server'
import { readMenuCounters } from '../../../server/core/menuCounters'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

// Números ao lado dos itens do menu: contas a receber e a pagar vencendo até hoje e lançamentos do banco a conciliar.
async function handleGET() {
  const session = await resolveErpApiAccess('erp.financeiro.visualizar')
  return NextResponse.json(await readMenuCounters(session.tenantId, { financeiro: true }), { headers: { 'Cache-Control': 'no-store' } })
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/menu/contadores' })
