import { receberAviso } from '@/products/erp/server/ecommerce/avisos'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const LIMITE = 256 * 1024

/** Avisos das lojas (webhooks). A assinatura é conferida no conector; o aviso só marca o que buscar de novo. */
export async function POST(request: Request, context: { params: Promise<{ plataforma: string }> }) {
  if (Number(request.headers.get('content-length') ?? 0) > LIMITE) return new Response(null, { status: 413 })
  const corpo = await request.text()
  if (corpo.length > LIMITE) return new Response(null, { status: 413 })
  try { return new Response(null, { status: await receberAviso((await context.params).plataforma, { cabecalhos: request.headers, corpo, parametros: new URL(request.url).searchParams }) }) } catch (e) {
    console.error(JSON.stringify({ scope: 'erp.ecommerce.avisos', message: (e as Error).message?.slice(0, 300) }))
    return new Response(null, { status: 500 })
  }
}
