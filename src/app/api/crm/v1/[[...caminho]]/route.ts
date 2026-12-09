// API v1 do CRM: uma rota para todas as operações (src/products/crm/server/api/operacoes.ts). Entra com chave de API
// (Authorization: Bearer otto_sk_…, escopos crm:leitura/crm:escrita) ou com o login do navegador (as telas do CRM).
// GET /api/crm/v1/openapi.json é a especificação.
import { z } from 'zod'
import { auth } from '@clerk/nextjs/server'
import { comRepeticao } from '@/lib/api/repeticao'
import { autenticarChave } from '@/products/analytics/server/chaves'
import { AnalyticsError } from '@/products/analytics/server/pg'
import { removeObjects } from '@/products/mcpcore/domains/workspace/server/media'
import { BASE_CRM, comandoCliCrm, executarOperacaoCrm, VERSAO_CRM } from '@/products/crm/server/api/apiV1'
import { acharOperacaoCrm, especificacaoCrm, OPERACOES } from '@/products/plataforma/server/apiV1'
import { appDb, InboxError, type Person } from '@/products/crm/server/core/db'
import { json } from '@/products/crm/server/core/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type P = { params: Promise<{ caminho?: string[] }> }
const LIMITE = 4 * 1024 * 1024

/** Pessoa fixa dos testes de tela ("usuario:empresa"), nunca em produção. */
function pessoaDeTeste(): Person | null {
  const t = process.env.NODE_ENV !== 'production' ? process.env.CRM_TESTE_USUARIO : undefined
  const [userId, orgId] = t?.split(':') ?? []
  return userId && orgId ? { userId, orgId } : null
}

function erro(error: unknown) {
  if (error instanceof InboxError) return json(error.status, { erro: error.message, codigo: error.code })
  if (error instanceof AnalyticsError) return json(error.status, { erro: error.message })
  if (error instanceof z.ZodError) return json(400, { erro: 'Dados inválidos: ' + error.issues.slice(0, 4).map(i => `${i.path.join('.') || 'corpo'} (${i.message})`).join('; '), codigo: 'INVALID' })
  const code = (error as { code?: string }).code
  if (code === '42501') return json(403, { erro: 'Seu perfil nesta empresa só pode visualizar.', codigo: 'FORBIDDEN' })
  if (code === '23505') return json(409, { erro: 'Já existe um registro com esses dados.', codigo: 'DUPLICATE' })
  if (code === '23514' || code === '22P02') return json(400, { erro: 'Confira os dados: algum campo está em formato inválido.', codigo: 'INVALID' })
  console.error(JSON.stringify({ scope: 'crm-api-v1', message: (error as Error).message?.slice(0, 300) }))
  return json(500, { erro: 'Não foi possível concluir. Tente de novo em instantes.' })
}

async function tratar(request: Request, { params }: P) {
  const { caminho = [] } = await params
  const rota = '/' + caminho.map(encodeURIComponent).join('/')
  const url = new URL(request.url)
  if (request.method === 'GET' && rota === '/openapi.json')
    return Response.json(especificacaoCrm(url.origin), { headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })
  if (request.method === 'GET' && rota === '/')
    return json(200, { versao: VERSAO_CRM, especificacao: `${url.origin}${BASE_CRM}/openapi.json`, documentacao: `${url.origin}/desenvolvedores/crm`,
      operacoes: OPERACOES.map(o => ({ id: o.id, metodo: o.metodo, caminho: o.caminho, escopo: `crm:${o.escopo}`, titulo: o.titulo, cli: comandoCliCrm(o) })) })
  const achada = acharOperacaoCrm(request.method, rota)
  if (!achada) return json(404, { erro: `Rota não encontrada: ${request.method} ${BASE_CRM}${rota}. Veja ${BASE_CRM}/openapi.json.` })
  if (achada === 'metodo') return json(405, { erro: `Método ${request.method} não aceito em ${BASE_CRM}${rota}.` })
  const { op, caminho: doCaminho } = achada
  try {
    let p: Person
    const cabecalho = request.headers.get('authorization') ?? ''
    if (/^bearer\s+/i.test(cabecalho)) {
      const c = await autenticarChave(cabecalho.replace(/^bearer\s+/i, '').trim(), `crm:${op.escopo}`)
      p = { userId: c.userId, orgId: c.orgId }
    } else {
      const teste = pessoaDeTeste()
      if (teste) p = teste
      else {
        const { userId, orgId } = await auth()
        if (!userId) return json(401, { erro: 'Entre no Otto ou envie uma chave de API (Authorization: Bearer otto_sk_…).' })
        if (!orgId) return json(403, { erro: 'Escolha uma empresa.' })
        p = { userId, orgId }
      }
      // Com o login, escritas só com corpo JSON (um formulário de outro site não consegue enviar assim sem pedir licença).
      if (op.metodo !== 'GET' && !(request.headers.get('content-type') ?? '').includes('json')) return json(415, { erro: 'Envie o corpo como application/json.' })
    }
    let corpo: Record<string, unknown> | undefined
    if (op.metodo !== 'GET') {
      const texto = await request.text()
      if (texto.length > LIMITE) return json(413, { erro: 'O corpo passa de 4 MiB.' })
      if (texto) { const v = JSON.parse(texto); if (!v || typeof v !== 'object' || Array.isArray(v)) return json(400, { erro: 'O corpo precisa ser um objeto JSON.' }); corpo = v }
    }
    const deps = { db: appDb, removeMedia: (paths: string[]) => removeObjects(paths) }
    const executar = async () => { try { return json(200, await executarOperacaoCrm(op, p, { caminho: doCaminho, query: url.searchParams, corpo }, url.origin, deps) as object) } catch (e) { return erro(e) } }
    const r = op.metodo === 'GET' ? await executar()
      : await comRepeticao({ empresa: `crm:${p.orgId}`, usuario: p.userId }, request.headers.get('idempotency-key'), op.id, [doCaminho, url.searchParams.toString(), corpo ?? null], executar)
    return r instanceof Response ? r : json(r.status, r.corpo as object)
  } catch (error) {
    if (error instanceof SyntaxError) return json(400, { erro: 'O corpo precisa ser JSON.' })
    return erro(error)
  }
}

export const GET = tratar, POST = tratar, PUT = tratar, PATCH = tratar, DELETE = tratar
