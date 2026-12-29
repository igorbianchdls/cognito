import { NextResponse } from 'next/server'
import { listarDesfazerAbertos } from '../../../server/vendas/desfazerVenda'
import { listarEstornosPendentes } from '../../../server/vendas/estornoExterno'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

/** O que falta concluir: estornos a fazer na maquininha ou no banco e vendas com o desfazer pela metade. */
export const GET = withErpHttp(async () => {
  const { tenantId } = await resolveErpApiAccess('erp.vendas.visualizar')
  const [estornos, vendas] = await Promise.all([listarEstornosPendentes(tenantId), listarDesfazerAbertos(tenantId)])
  return NextResponse.json({ estornos: estornos.registros, vendas: vendas.registros })
}, { operation: 'GET /api/erp/vendas/estornos' })
