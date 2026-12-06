// API v1 do ERP: uma rota para todas as operações (src/products/erp/api/v1/operacoes.ts). Entra com chave de API
// (Authorization: Bearer otto_sk_…, escopos erp:leitura/erp:escrita) ou com o login do navegador.
// GET /api/erp/v1/openapi.json é a especificação.
import { autenticarChave } from '@/products/analytics/server/chaves'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { resolveErpSession } from '@/products/erp/server/core/access'
import { sessaoErpDaPessoa } from '@/products/erp/server/core/sessaoDaPessoa'
import { acharOperacaoErp, BASE_ERP, comandoCliErp, especificacaoErp, VERSAO_ERP } from '@/products/erp/api/v1/especificacao'
import { erroErp, executarOperacaoErp } from '@/products/erp/api/v1/executar'
import { OPERACOES_ERP } from '@/products/erp/api/v1/operacoes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type P = { params: Promise<{ caminho?: string[] }> }
const LIMITE = 4 * 1024 * 1024

async function tratar(request: Request, contexto: P) {
  try { return await atender(request, contexto) } catch (error) {
    console.error(JSON.stringify({ scope: 'erp-api-v1', message: (error as Error).message?.slice(0, 300) }))
    return erroErp(500, 'ERP_UNAVAILABLE', 'Não foi possível concluir no ERP. Tente de novo em instantes.')
  }
}

async function atender(request: Request, { params }: P) {
  const { caminho = [] } = await params
  const rota = '/' + caminho.map(encodeURIComponent).join('/')
  const url = new URL(request.url)
  if (request.method === 'GET' && rota === '/openapi.json')
    return Response.json(await especificacaoErp(url.origin), { headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })
  if (request.method === 'GET' && rota === '/')
    return Response.json({ versao: VERSAO_ERP, especificacao: `${url.origin}${BASE_ERP}/openapi.json`, documentacao: `${url.origin}/desenvolvedores/erp`,
      operacoes: OPERACOES_ERP.map(o => ({ id: o.id, metodo: o.metodo, caminho: o.caminho, escopo: `erp:${o.escopo}`, titulo: o.titulo, cli: comandoCliErp(o) })) }, { headers: { 'cache-control': 'no-store' } })
  const achada = acharOperacaoErp(request.method, rota)
  if (!achada) return erroErp(404, 'NOT_FOUND', `Rota não encontrada: ${request.method} ${BASE_ERP}${rota}. Veja ${BASE_ERP}/openapi.json.`)
  if (achada === 'metodo') return erroErp(405, 'METHOD_NOT_ALLOWED', `Método ${request.method} não aceito em ${BASE_ERP}${rota}.`)
  const { op, caminho: doCaminho } = achada

  // Quem pede: a chave (age como quem a criou, na empresa dela) ou o login do navegador.
  const auth = request.headers.get('authorization') ?? ''
  let sessao
  if (/^bearer\s+/i.test(auth)) {
    try {
      const c = await autenticarChave(auth.replace(/^bearer\s+/i, '').trim(), `erp:${op.escopo}`)
      sessao = await sessaoErpDaPessoa(c.userId, { clerkOrganizationId: c.orgId })
      if (!sessao) return erroErp(403, 'ACCESS_DENIED', 'Quem criou esta chave não tem acesso ao ERP desta empresa.')
    } catch (error) {
      if (error instanceof AnalyticsError) return erroErp(error.status, error.status === 429 ? 'RATE_LIMITED' : error.status === 403 ? 'INSUFFICIENT_SCOPE' : 'AUTH_REQUIRED', error.message)
      throw error
    }
  } else {
    sessao = await resolveErpSession()
    if (!sessao) return erroErp(401, 'AUTH_REQUIRED', 'Entre no Otto ou envie uma chave de API (Authorization: Bearer otto_sk_…).')
    // Com o login, escritas só com corpo JSON (um formulário de outro site não consegue enviar assim sem pedir licença).
    if (op.metodo !== 'GET' && !(request.headers.get('content-type') ?? '').includes('json')) return erroErp(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envie o corpo como application/json.')
  }

  let corpo: unknown
  if (op.metodo !== 'GET') {
    const texto = await request.text()
    if (texto.length > LIMITE) return erroErp(413, 'REQUEST_TOO_LARGE', 'O corpo passa de 4 MiB.')
    if (texto) { try { corpo = JSON.parse(texto) } catch { return erroErp(400, 'INVALID_JSON', 'Envie um corpo JSON válido.') } }
    if (corpo !== undefined && (typeof corpo !== 'object' || corpo === null || Array.isArray(corpo))) return erroErp(400, 'INVALID_JSON', 'O corpo precisa ser um objeto JSON.')
  }
  return executarOperacaoErp(op, sessao, { caminho: doCaminho, query: url.searchParams, corpo, cabecalhos: request.headers, origem: url.origin })
}

export const GET = tratar, POST = tratar, PUT = tratar, PATCH = tratar, DELETE = tratar
