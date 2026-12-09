// Envio público de um formulário de captura do CRM (a página /f/<token> ou o site da empresa). Aceita JSON ou formulário.
import { appDb, InboxError } from '@/products/crm/server/core/db'
import { receberEnvio } from '@/products/crm/server/vendas/formularios'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'cache-control': 'no-store' }
// Limite simples por endereço (por instância): 10 envios por minuto.
const vistos = new Map<string, number[]>()
function demais(ip: string) {
  const agora = Date.now(), lista = (vistos.get(ip) ?? []).filter(t => agora - t < 60_000)
  lista.push(agora); vistos.set(ip, lista)
  if (vistos.size > 5000) vistos.clear()
  return lista.length > 10
}

export function OPTIONS() { return new Response(null, { status: 204, headers: CORS }) }

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local'
  if (demais(ip)) return Response.json({ erro: 'Muitos envios. Tente em um minuto.' }, { status: 429, headers: CORS })
  const tipo = request.headers.get('content-type') ?? ''
  const bruto = await request.text()
  if (bruto.length > 32 * 1024) return Response.json({ erro: 'Envio grande demais.' }, { status: 413, headers: CORS })
  let dados: Record<string, unknown>
  try { dados = tipo.includes('json') ? JSON.parse(bruto || '{}') : Object.fromEntries(new URLSearchParams(bruto)) } catch { return Response.json({ erro: 'Envio inválido.' }, { status: 400, headers: CORS }) }
  try {
    const r = await receberEnvio(appDb.service, token, dados)
    if (!tipo.includes('json')) return Response.redirect(new URL(`/f/${token}?enviado=1`, request.url), 303)
    return Response.json({ ok: true, mensagem: r.mensagem }, { headers: CORS })
  } catch (error) {
    if (error instanceof InboxError) return Response.json({ erro: error.message }, { status: error.status, headers: CORS })
    console.error(JSON.stringify({ scope: 'crm', code: 'FORM_FAILED', message: (error as Error).message }))
    return Response.json({ erro: 'Não foi possível enviar. Tente de novo.' }, { status: 500, headers: CORS })
  }
}
