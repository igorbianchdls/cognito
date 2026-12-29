import { NextResponse } from 'next/server'
import { ativarPdv } from '../../../server/pdv/acesso'
import { ativarSchema } from '../../../shared/pdv'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv } from './http'

/** Confirma que a empresa pode usar a maquininha não integrada no estado dela. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await acessoPdv('erp.pdv.supervisionar'), { uf } = await parseErpBody(request, ativarSchema)
  return NextResponse.json(await ativarPdv(ctx, uf))
}, { operation: 'POST /api/erp/pdv/ativacao' })
