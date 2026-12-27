import { NextResponse } from 'next/server'
import { alterarFotos, excluirFoto, fotoBody, fotosAlterarBody, listarFotos, prepararFoto } from '../../../server/cadastros/fotosProduto'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { erpFailure, parseErpBody } from '../../http/responses'

type Contexto = { params: Promise<{ id: string }> }
const produto = async (c: Contexto) => Number((await c.params).id)
export const GET = withErpHttp(async (_request: Request, context: Contexto) => NextResponse.json({ records: await listarFotos((await resolveErpApiAccess('erp.cadastros.visualizar')).tenantId, await produto(context)) }), { operation: 'GET /api/erp/produtos/[id]/fotos' })
/** Prepara o envio: devolve o link para o navegador mandar o arquivo direto ao armazenamento. */
export const POST = withErpHttp(async (request: Request, context: Contexto) => {
  const ctx = await resolveErpApiAccess('erp.cadastros.gerenciar')
  return NextResponse.json(await prepararFoto(ctx.tenantId, ctx.sharedUserId, await produto(context), await parseErpBody(request, fotoBody)), { status: 201 })
}, { operation: 'POST /api/erp/produtos/[id]/fotos' })
/** Confirma a foto enviada ou muda a ordem (a primeira é a capa). */
export const PATCH = withErpHttp(async (request: Request, context: Contexto) => {
  const ctx = await resolveErpApiAccess('erp.cadastros.gerenciar')
  return NextResponse.json(await alterarFotos(ctx.tenantId, await produto(context), await parseErpBody(request, fotosAlterarBody)))
}, { operation: 'PATCH /api/erp/produtos/[id]/fotos' })
export const DELETE = withErpHttp(async (request: Request, context: Contexto) => {
  const ctx = await resolveErpApiAccess('erp.cadastros.gerenciar'), foto = Number(new URL(request.url).searchParams.get('foto'))
  if (!Number.isSafeInteger(foto) || foto <= 0) return erpFailure('Foto inválida.', 422)
  return NextResponse.json(await excluirFoto(ctx.tenantId, await produto(context), foto))
}, { operation: 'DELETE /api/erp/produtos/[id]/fotos' })
