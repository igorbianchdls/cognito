// API v1 do Analytics: uma rota para todas as operações (src/products/analytics/server/operacoes.ts). Entra com chave de
// API (Authorization: Bearer otto_sk_…) ou com o login do navegador. GET /api/analytics/v1/openapi.json é a especificação.
import { acharRota, BASE, daQuery, especificacao, executarOperacao, VERSAO } from '@/products/analytics/server/api'
import { contextoOuChave, erroParaResposta, json } from '@/products/analytics/server/http'
import { OPERACOES } from '@/products/analytics/server/operacoes'
import { comoPessoa } from '@/products/analytics/server/pg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type P = { params: Promise<{ caminho?: string[] }> }

async function tratar(request: Request, { params }: P) {
  const { caminho = [] } = await params
  const rota = '/' + caminho.map(encodeURIComponent).join('/')
  const url = new URL(request.url)
  if (request.method === 'GET' && rota === '/openapi.json')
    return Response.json(especificacao(url.origin), { headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })
  if (request.method === 'GET' && rota === '/')
    return json(200, { versao: VERSAO, especificacao: `${url.origin}${BASE}/openapi.json`, documentacao: `${url.origin}/desenvolvedores/analytics`,
      operacoes: OPERACOES.map(o => ({ id: o.id, metodo: o.metodo, caminho: o.caminho, escopo: `analytics:${o.escopo}`, titulo: o.titulo })) })
  const achada = acharRota(request.method, rota)
  if (!achada) return json(404, { erro: `Rota não encontrada: ${request.method} ${BASE}${rota}. Veja ${BASE}/openapi.json.` })
  if (achada === 'metodo') return json(405, { erro: `Método ${request.method} não aceito em ${BASE}${rota}.` })
  const { op, params: doCaminho } = achada
  const ctx = await contextoOuChave(request, `analytics:${op.escopo}`)
  if (ctx instanceof Response) return ctx
  // Com o login do navegador, escritas só com corpo JSON (um formulário de outro site não consegue enviar assim sem pedir licença).
  if (!request.headers.get('authorization') && request.method !== 'GET' && !(request.headers.get('content-type') ?? '').includes('application/json'))
    return json(415, { erro: 'Envie o corpo como application/json.' })
  try {
    const corpo = request.method === 'GET' || request.method === 'DELETE' ? {} : await request.text().then(t => t ? JSON.parse(t) : {})
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return json(400, { erro: 'O corpo precisa ser um objeto JSON.' })
    const entrada = { ...daQuery(op.entrada(), url.searchParams), ...corpo, ...doCaminho }
    return json(200, await comoPessoa(ctx, db => executarOperacao(op, db, ctx, entrada, url.origin)))
  } catch (error) {
    return erroParaResposta(`v1:${op.id}`, error)
  }
}

export const GET = tratar, POST = tratar, PUT = tratar, PATCH = tratar, DELETE = tratar
