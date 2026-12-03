import { NextResponse } from 'next/server'
import { z } from 'zod'
import { updateUnit } from '../../../server/cadastros/brandsUnits'
import { resolveErpApiAccess } from '../../http/access'
import { parseErpBody } from '../../http/responses'
import { withErpHttp } from '../../http/handler'
import { ErpDomainError } from '../../../shared/erpErrors'

/** Corpo aceito ao editar unidade de medida. */
export const corpoEditar = z.object({ values: z.object({ nome: z.string().min(1).max(120), abreviacao: z.string().min(1).max(12), status: z.enum(['ativo', 'inativo']).optional() }).strict() }).strict()

async function handlePATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const access = await resolveErpApiAccess('erp.cadastros.gerenciar')
  const id = Number((await context.params).id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'Unidade de medida inválida.', 422)
  const body = await parseErpBody(request, corpoEditar)
  return NextResponse.json(await updateUnit(access.tenantId, access.sharedUserId, id, body.values))
}
export const PATCH = withErpHttp(handlePATCH, { operation: 'PATCH /api/erp/unidades-medida/[id]' })
