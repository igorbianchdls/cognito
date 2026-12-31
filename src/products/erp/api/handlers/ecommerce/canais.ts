import { NextResponse } from 'next/server'
import { z } from 'zod'
import { iniciarConexao, listarCanais } from '../../../server/ecommerce/canais'
import { comErroDaLoja } from '../../../server/ecommerce/falhas'
import { PLATAFORMAS } from '../../../shared/ecommerce'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'
import { parseErpBody } from '../../http/responses'

const conectar = z.object({ plataforma: z.enum(PLATAFORMAS), dados: z.record(z.string().max(30), z.string().max(500)).optional() }).strict()
/** Lojas conectadas e os canais que dá para conectar. */
export const GET = withErpHttp(async () => NextResponse.json(await listarCanais((await resolveErpApiAccess('erp.vendas.visualizar')).tenantId)), { operation: 'GET /api/erp/ecommerce/canais' })
/** Começa a conexão: devolve o endereço em que o dono da loja autoriza o Otto ou, com as chaves da loja, a loja já ligada. */
export const POST = withErpHttp(async (request: Request) => {
  const ctx = await resolveErpApiAccess('erp.configuracoes.gerenciar'), { plataforma, dados } = await parseErpBody(request, conectar)
  return NextResponse.json(await comErroDaLoja(() => iniciarConexao(ctx.tenantId, ctx.sharedUserId, plataforma, dados)))
}, { operation: 'POST /api/erp/ecommerce/canais' })
