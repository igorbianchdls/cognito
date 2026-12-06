import { NextResponse } from 'next/server'
import { z } from 'zod'
import { updateCostCenter } from '../../../server/cadastros/costCenters'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { withErpHttp } from '../../http/handler'
import { ErpDomainError } from '../../../shared/erpErrors'

/** Corpo aceito ao editar um centro de custo. */
export const corpoEditar = z.object({ values: z.object({ nome: z.string().min(1).max(200), codigo: z.string().max(60).optional(), status: z.enum(['ativo', 'inativo']).optional() }).strict() }).strict()

async function handlePATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const access = await resolveErpApiAccess('erp.cadastros.gerenciar')
  const id = Number((await context.params).id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'Centro de custo inválido.', 422)
  const body = await parseErpBody(request, corpoEditar)
  return NextResponse.json(await updateCostCenter(access.tenantId, access.sharedUserId, id, body.values))
}
export const PATCH = withErpHttp(handlePATCH, { operation: 'PATCH /api/erp/centros-custo/[id]' })
