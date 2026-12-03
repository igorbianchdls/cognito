// A API v1 do Analytics e o que a API, o conector e o CLI têm em comum: achar a operação, validar a entrada, conferir o
// site como a pessoa e executar. Também gera a especificação OpenAPI a partir das operações (com as descrições de cada
// campo), para a página de documentação, o CLI e quem integra.
import { z } from 'zod'
import { paraJsonSchema, valoresDaUrl } from '@/lib/api/esquemas'
import { propriedadeVisivel } from './motor'
import { OPERACOES, type Operacao } from './operacoes'
import { AnalyticsError, type Contexto, type Db } from './pg'

export const VERSAO = '1.0.0'
/** O comando do CLI de cada operação: o nome da ferramenta sem analytics_ e com hífens (ex.: listar-sites). */
export const comandoCli = (op: Pick<Operacao, 'ferramenta'>) => op.ferramenta.replace(/^analytics_/, '').replace(/_/g, '-')
export const BASE = '/api/analytics/v1'

const siteId = () => z.string().uuid().describe('Site ou app medido (id de GET /sites; no conector, de analytics_listar_sites).')
/** A entrada completa de uma operação: a dela, mais site_id quando é de um site. */
export const entradaCompleta = (op: Operacao) => op.porSite ? op.entrada().extend({ site_id: siteId() }) : op.entrada()

/** Executa com um banco já como a pessoa (comoPessoa na API, ctx.as no conector). */
export async function executarOperacao(op: Operacao, db: Db, ctx: Contexto, bruto: Record<string, unknown>, origem = 'https://ottogestao.com.br') {
  const { site_id, ...resto } = bruto
  const e = op.entrada().parse(resto)
  const site = op.porSite ? await propriedadeVisivel(db, String(site_id ?? '')) : { id: '', workspace_id: ctx.orgId, name: '' }
  return op.executar({ db, ctx, site, e, origem })
}

// ---------------------------------------------------------------- rotas: método + caminho → operação e parâmetros

const padroes = OPERACOES.map(op => {
  const nomes: string[] = []
  const re = new RegExp('^' + op.caminho.replace(/\{(\w+)\}/g, (_m, n: string) => { nomes.push(n); return '([^/]+)' }) + '$')
  return { op, re, nomes }
})
export function acharRota(metodo: string, caminho: string) {
  let existe = false
  for (const p of padroes) {
    const m = p.re.exec(caminho)
    if (!m) continue
    existe = true
    if (p.op.metodo !== metodo) continue
    const params: Record<string, string> = {}
    p.nomes.forEach((n, i) => { params[n === 'site' ? 'site_id' : n] = decodeURIComponent(m[i + 1]) })
    return { op: p.op, params }
  }
  return existe ? 'metodo' as const : null
}

export { paraJsonSchema } from '@/lib/api/esquemas'
export const daQuery = (schema: z.AnyZodObject, q: URLSearchParams) => { try { return valoresDaUrl(schema, q) } catch (e) { throw new AnalyticsError((e as Error).message) } }

type Json = Record<string, unknown>
/** Os campos de uma operação que não estão no caminho. */
function camposFora(op: Operacao) {
  const noCaminho = new Set([...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1] === 'site' ? 'site_id' : m[1]))
  const j = paraJsonSchema(op.entrada()) as { properties: Record<string, Json>; required?: string[] }
  return { noCaminho, props: Object.fromEntries(Object.entries(j.properties).filter(([k]) => !noCaminho.has(k))), req: (j.required ?? []).filter(k => !noCaminho.has(k)) }
}

export function especificacao(origem = 'https://ottogestao.com.br') {
  const paths: Record<string, Json> = {}
  for (const op of OPERACOES) {
    const { noCaminho, props, req } = camposFora(op)
    const todos = paraJsonSchema(op.entrada()) as { properties: Record<string, Json> }
    const parametros: Json[] = [...noCaminho].map(n => ({ name: n === 'site_id' ? 'site' : n, in: 'path', required: true,
      schema: n === 'site_id' ? { type: 'string', format: 'uuid' } : { type: 'string' }, description: n === 'site_id' ? 'Site ou app medido (id de GET /sites; no conector, de analytics_listar_sites).' : todos.properties[n]?.description }))
    const corpo = op.metodo !== 'GET' && op.metodo !== 'DELETE'
    if (!corpo) for (const [k, s] of Object.entries(props)) parametros.push({ name: k, in: 'query', required: req.includes(k), schema: s, description: s.description,
      ...(s.type === 'array' || s.type === 'object' ? { 'x-formato': 'JSON na URL' } : {}) })
    const caminho = op.caminho
    paths[caminho] = { ...(paths[caminho] ?? {}), [op.metodo.toLowerCase()]: {
      operationId: op.id, summary: op.titulo, description: op.descricao + (op.impacto ? ' (No conector do Claude/ChatGPT, pede confirmação antes.)' : ''), tags: [op.grupo],
      'x-ferramenta-mcp': op.ferramenta, 'x-cli': comandoCli(op), 'x-escopo': `analytics:${op.escopo}`, security: [{ chave: [`analytics:${op.escopo}`] }, { sessao: [] }],
      parameters: parametros,
      ...(corpo ? { requestBody: { required: req.length > 0, content: { 'application/json': { schema: { type: 'object', properties: props, ...(req.length ? { required: req } : {}), additionalProperties: false } } } } } : {}),
      responses: { 200: { description: 'Resultado em JSON.' }, 400: { $ref: '#/components/responses/Erro' }, 401: { $ref: '#/components/responses/Erro' }, 403: { $ref: '#/components/responses/Erro' },
        404: { $ref: '#/components/responses/Erro' }, 429: { $ref: '#/components/responses/Erro' } },
    } }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Otto Analytics API', version: VERSAO, description: 'Visitas, eventos, funis, pessoas, flags, experimentos, pesquisas e gravações dos sites medidos pelo Otto. '
      + 'Autentique com uma chave (Configurações → Chaves de API) no cabeçalho Authorization: Bearer otto_sk_…. A chave age como quem a criou, com os escopos que recebeu; '
      + 'limite de pedidos por minuto por chave. Datas em AAAA-MM-DD no horário de Brasília. Erros: { "erro": "mensagem" } com o status HTTP. '
      + 'As mesmas operações existem no conector do Claude/ChatGPT (x-ferramenta-mcp) e no CLI (otto).' },
    servers: [{ url: origem + BASE }],
    components: {
      securitySchemes: { chave: { type: 'http', scheme: 'bearer', bearerFormat: 'otto_sk_…', description: 'Chave de API da empresa.' }, sessao: { type: 'apiKey', in: 'cookie', name: '__session', description: 'Login do navegador (as telas do Otto).' } },
      responses: { Erro: { description: 'Erro com mensagem.', content: { 'application/json': { schema: { type: 'object', properties: { erro: { type: 'string' } }, required: ['erro'] } } } } },
    },
    paths,
  }
}
