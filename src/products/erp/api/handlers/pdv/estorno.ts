import { NextResponse } from 'next/server'
import { z } from 'zod'
import { confirmarEstornoPdv } from '../../../server/pdv/desfazer'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'
import { acessoPdv, idDe, type ComId } from './http'

const corpo = z.object({ pagamento_id: z.number().int().positive() }).strict()
/** Confirma que o cartão ou o Pix já foi estornado na maquininha ou no banco. */
export const POST = withErpHttp(async (request: Request, context: ComId) => {
  const ctx = await acessoPdv('erp.pdv.operar'), { pagamento_id } = await parseErpBody(request, corpo)
  return NextResponse.json(await confirmarEstornoPdv(ctx, await idDe(context), pagamento_id))
}, { operation: 'POST /api/erp/pdv/vendas/[id]/estorno' })
