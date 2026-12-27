import { NextResponse } from 'next/server'
import { criarVariacoes, listarVariacoes, variacoesBody } from '../../../server/cadastros/variacoes'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'

type Contexto = { params: Promise<{ id: string }> }
export const GET = withErpHttp(async (_request: Request, context: Contexto) => {
  const ctx = await resolveErpApiAccess('erp.cadastros.visualizar')
  return NextResponse.json({ records: await listarVariacoes(ctx.tenantId, Number((await context.params).id)) })
}, { operation: 'GET /api/erp/produtos/[id]/variacoes' })
/** Cria as combinações que faltam (cor, tamanho), cada uma com SKU, preço e estoque próprios. */
export const POST = withErpHttp(async (request: Request, context: Contexto) => {
  const ctx = await resolveErpApiAccess('erp.cadastros.gerenciar')
  return NextResponse.json(await criarVariacoes(ctx.tenantId, ctx.sharedUserId, Number((await context.params).id), await parseErpBody(request, variacoesBody)), { status: 201 })
}, { operation: 'POST /api/erp/produtos/[id]/variacoes' })
