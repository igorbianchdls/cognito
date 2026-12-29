import { NextResponse } from 'next/server'
import { alterarCaixa } from '../../../server/pdv/caixas'
import { caixaAlterarSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

export const PATCH = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.supervisionar')
  return NextResponse.json(await alterarCaixa(ctx, await idDe(context), await parseErpBody(request, caixaAlterarSchema)))
}, { operation: 'PATCH /api/erp/pdv/caixas/[id]' })
