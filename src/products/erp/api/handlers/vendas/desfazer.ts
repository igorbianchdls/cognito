import { NextResponse } from 'next/server'
import { z } from 'zod'
import { desfazerNoTurnoAberto } from '../../../server/pdv/desfazer'
import { desfazerVenda } from '../../../server/vendas/desfazerVenda'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'

const corpo = z.object({ motivo: z.string().trim().min(15, 'Explique o motivo com ao menos 15 caracteres.').max(255), versao: z.number().int().positive().optional() }).strict()
/** Cancela as notas, estorna os recebimentos, devolve o estoque e cancela a venda. Repetir continua de onde parou. */
export const POST = withErpHttp(async (request: Request, context: { params: Promise<{ id: string }> }) => {
  const ctx = await resolveErpApiAccess('erp.vendas.gerenciar'), dados = await parseErpBody(request, corpo), venda = Number((await context.params).id)
  return NextResponse.json(await desfazerVenda({ empresa: ctx.tenantId, pessoa: ctx.sharedUserId, venda, ...dados,
    aoConcluir: (client, desfeitos) => desfazerNoTurnoAberto(client, ctx.tenantId, ctx.sharedUserId, venda, desfeitos) }))
}, { operation: 'POST /api/erp/vendas/[id]/desfazer' })
