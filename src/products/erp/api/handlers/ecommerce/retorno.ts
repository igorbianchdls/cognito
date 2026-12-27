import { NextResponse } from 'next/server'
import { runWithErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { concluirConexao } from '../../../server/ecommerce/canais'
import { mensagemDe } from '../../../server/ecommerce/falhas'
import { isPlataforma } from '../../../shared/ecommerce'
import { resolveErpApiAccess } from '../../http/access'
import { withErpHttp } from '../../http/handler'

/** Volta da autorização no site da loja. É uma navegação do navegador: termina sempre na tela de Lojas, com o resultado. */
export const GET = withErpHttp(async (request: Request, context: { params: Promise<{ plataforma: string }> }) => {
  const ctx = await resolveErpApiAccess('erp.configuracoes.gerenciar'), { plataforma } = await context.params, url = new URL(request.url)
  const destino = new URL('/erp/ecommerce/lojas', process.env.NEXT_PUBLIC_APP_URL || url.origin)
  try {
    if (!isPlataforma(plataforma)) destino.searchParams.set('erro', 'Loja desconhecida.')
    else {
      // O estado assinado garante que esta volta é da mesma empresa e pessoa; por isso o GET pode gravar.
      const { id } = await runWithErpDatabaseContext({ tenantId: ctx.tenantId, userId: ctx.sharedUserId, timeZone: ctx.timeZone }, () => concluirConexao(ctx.tenantId, ctx.sharedUserId, plataforma, url.searchParams))
      destino.searchParams.set('conectada', String(id))
    }
  } catch (e) { destino.searchParams.set('erro', mensagemDe(e).slice(0, 300)) }
  return NextResponse.redirect(destino, { status: 303, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}, { operation: 'GET /api/erp/ecommerce/retorno/[plataforma]' })
