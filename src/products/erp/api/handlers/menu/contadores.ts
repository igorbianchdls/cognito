import { NextResponse } from 'next/server'
import { readMenuCounters } from '../../../server/core/menuCounters'
import { resolveErpApiAnyAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

// Números ao lado dos itens do menu: contas a receber e a pagar vencendo até hoje, lançamentos do banco a conciliar e notas
// com falha. Cada perfil recebe só o das áreas que vê.
async function handleGET() {
  const session = await resolveErpApiAnyAccess(['erp.financeiro.visualizar', 'erp.vendas.visualizar'])
  const can = { financeiro: session.capabilities.includes('erp.financeiro.visualizar'), vendas: session.capabilities.includes('erp.vendas.visualizar') }
  return NextResponse.json(await readMenuCounters(session.tenantId, can), { headers: { 'Cache-Control': 'no-store' } })
}
export const GET = withErpHttp(handleGET, { operation: 'GET /api/erp/menu/contadores' })
