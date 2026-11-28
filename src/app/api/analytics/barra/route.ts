import { acaoSchema, criarAcaoDaBarra, dadosBarra, lerTokenBarra } from '@/products/analytics/server/produto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Público, mas só com o token assinado da barra (gerado no Otto por quem pode alterar o site, vale 2 horas).
const cors = (origin: string | null) => ({ 'access-control-allow-origin': origin ?? '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' })
const resp = (status: number, origin: string | null, body: unknown) => Response.json(body, { status, headers: { ...cors(origin), 'cache-control': 'no-store' } })
export function OPTIONS(request: Request) { return new Response(null, { status: 204, headers: cors(request.headers.get('origin')) }) }

/** GET ?t&pagina&aparelho: o mapa de calor da página e as ações do site. */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams, origin = request.headers.get('origin')
  const prop = lerTokenBarra(q.get('t') ?? '')
  if (!prop) return resp(401, origin, { erro: 'Abra a barra de novo pelo Otto (o link vale 2 horas).' })
  const pagina = (q.get('pagina') ?? '/').slice(0, 500), aparelho = (['desktop', 'mobile', 'tablet'].includes(q.get('aparelho') ?? '') ? q.get('aparelho') : 'desktop') as 'desktop'
  return resp(200, origin, await dadosBarra(prop, pagina.startsWith('/') ? pagina : '/', aparelho))
}

/** POST text/plain { t, acao: { evento, seletor, pagina, texto } }: clicar num elemento e dar nome ao evento. */
export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  const corpo = await request.text().then(t => { try { return JSON.parse(t.slice(0, 8000)) } catch { return null } }) as { t?: string; acao?: unknown } | null
  const prop = lerTokenBarra(corpo?.t ?? '')
  if (!prop) return resp(401, origin, { erro: 'Abra a barra de novo pelo Otto (o link vale 2 horas).' })
  const a = acaoSchema.safeParse(corpo?.acao)
  if (!a.success) return resp(400, origin, { erro: a.error.issues[0]?.message ?? 'Ação inválida.' })
  return resp(200, origin, await criarAcaoDaBarra(prop, a.data))
}
