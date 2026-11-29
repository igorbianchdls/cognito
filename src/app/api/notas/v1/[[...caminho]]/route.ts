// API v1 das Notas: uma rota para todas as operações (src/products/notas/server/operacoes.ts). Entra com chave de API
// (Authorization: Bearer otto_sk_…, escopos notas:leitura/notas:escrita) ou com o login do navegador.
// GET /api/notas/v1/openapi.json é a especificação.
import { z } from 'zod'
import { comRepeticao } from '@/lib/api/repeticao'
import { autenticarChave } from '@/products/analytics/server/chaves'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { acharOperacaoNotas, BASE_NOTAS, comandoCliNotas, especificacaoNotas, executarOperacaoNotas, VERSAO_NOTAS } from '@/products/notas/server/apiV1'
import { NotasError, type Contexto } from '@/products/notas/server/db'
import { contexto, json } from '@/products/notas/server/http'
import { OPERACOES_NOTAS } from '@/products/notas/server/operacoes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type P = { params: Promise<{ caminho?: string[] }> }
const LIMITE = 16 * 1024 * 1024

function erro(error: unknown) {
  if (error instanceof NotasError) return json(error.status, { erro: error.message })
  if (error instanceof AnalyticsError) return json(error.status, { erro: error.message })
  if (error instanceof z.ZodError) return json(400, { erro: 'Dados inválidos: ' + error.issues.slice(0, 4).map(i => `${i.path.join('.') || 'corpo'} (${i.message})`).join('; ') })
  const code = (error as { code?: string }).code
  if (code === '42501') return json(403, { erro: 'Seu perfil nesta empresa só pode visualizar.' })
  if (['42P01', '3F000'].includes(code ?? '')) return json(503, { erro: 'As Notas estão em preparação. Volte em breve.' })
  console.error(JSON.stringify({ scope: 'notas-api-v1', message: (error as Error).message?.slice(0, 300) }))
  return json(500, { erro: 'Não foi possível concluir. Tente de novo em instantes.' })
}

async function tratar(request: Request, { params }: P) {
  const { caminho = [] } = await params
  const rota = '/' + caminho.map(encodeURIComponent).join('/')
  const url = new URL(request.url)
  if (request.method === 'GET' && rota === '/openapi.json')
    return Response.json(especificacaoNotas(url.origin), { headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })
  if (request.method === 'GET' && rota === '/')
    return json(200, { versao: VERSAO_NOTAS, especificacao: `${url.origin}${BASE_NOTAS}/openapi.json`, documentacao: `${url.origin}/desenvolvedores/notas`,
      operacoes: OPERACOES_NOTAS.map(o => ({ id: o.id, metodo: o.metodo, caminho: o.caminho, escopo: `notas:${o.escopo}`, titulo: o.titulo, cli: comandoCliNotas(o) })) })
  const achada = acharOperacaoNotas(request.method, rota)
  if (!achada) return json(404, { erro: `Rota não encontrada: ${request.method} ${BASE_NOTAS}${rota}. Veja ${BASE_NOTAS}/openapi.json.` })
  if (achada === 'metodo') return json(405, { erro: `Método ${request.method} não aceito em ${BASE_NOTAS}${rota}.` })
  const { op, caminho: doCaminho } = achada
  try {
    let ctx: Contexto
    const auth = request.headers.get('authorization') ?? ''
    if (/^bearer\s+/i.test(auth)) {
      const c = await autenticarChave(auth.replace(/^bearer\s+/i, '').trim(), `notas:${op.escopo}`)
      ctx = { userId: c.userId, orgId: c.orgId }
    } else {
      const s = await contexto()
      if (s instanceof Response) return json(s.status, { erro: s.status === 401 ? 'Entre no Otto ou envie uma chave de API (Authorization: Bearer otto_sk_…).' : 'Escolha uma empresa.' })
      ctx = s
      // Com o login, escritas só com corpo JSON (um formulário de outro site não consegue enviar assim sem pedir licença).
      if (op.metodo !== 'GET' && !(request.headers.get('content-type') ?? '').includes('json')) return json(415, { erro: 'Envie o corpo como application/json.' })
    }
    let corpo: Record<string, unknown> | undefined
    if (op.metodo !== 'GET') {
      const texto = await request.text()
      if (texto.length > LIMITE) return json(413, { erro: 'O corpo passa de 16 MiB.' })
      if (texto) { const v = JSON.parse(texto); if (!v || typeof v !== 'object' || Array.isArray(v)) return json(400, { erro: 'O corpo precisa ser um objeto JSON.' }); corpo = v }
    }
    const executar = async () => { try { return json(200, await executarOperacaoNotas(op, ctx, { caminho: doCaminho, query: url.searchParams, corpo }, url.origin)) } catch (e) { return erro(e) } }
    const r = op.metodo === 'GET' ? await executar()
      : await comRepeticao({ empresa: `notas:${ctx.orgId}`, usuario: ctx.userId }, request.headers.get('idempotency-key'), op.id, [doCaminho, url.searchParams.toString(), corpo ?? null], executar)
    return r instanceof Response ? r : json(r.status, r.corpo)
  } catch (error) {
    if (error instanceof SyntaxError) return json(400, { erro: 'O corpo precisa ser JSON.' })
    return erro(error)
  }
}

export const GET = tratar, POST = tratar, PUT = tratar, PATCH = tratar, DELETE = tratar
