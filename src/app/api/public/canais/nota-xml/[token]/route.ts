import { xmlDoLink } from '@/products/erp/server/ecommerce/linkNota'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
const PRIVADO = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }

/** XML da NF-e pelo link que fica no pedido da loja. Sem login: o token assinado é a credencial. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const nota = await xmlDoLink((await context.params).token)
    if (!nota) return new Response('Link inválido ou vencido.', { status: 404, headers: PRIVADO })
    return new Response(nota.xml, { headers: { ...PRIVADO, 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `inline; filename="${nota.chave}.xml"` } })
  } catch (e) {
    console.error(JSON.stringify({ scope: 'erp.ecommerce.nota-xml', message: (e as Error).message?.slice(0, 300) }))
    return new Response('Não foi possível abrir a nota agora.', { status: 500, headers: PRIVADO })
  }
}
