// A API v1 do Analytics e o que a API, o conector e o CLI têm em comum: achar a operação, validar a entrada, conferir o
// site como a pessoa e executar. Também gera a especificação OpenAPI a partir das operações (com as descrições de cada
// campo), para a página de documentação, o CLI e quem integra.
import { z } from 'zod'
import { propriedadeVisivel } from './motor'
import { OPERACOES, type Operacao } from './operacoes'
import { AnalyticsError, type Contexto, type Db } from './pg'

export const VERSAO = '1.0.0'
/** O comando do CLI de cada operação: o nome da ferramenta sem analytics_ e com hífens (ex.: listar-sites). */
export const comandoCli = (op: Pick<Operacao, 'ferramenta'>) => op.ferramenta.replace(/^analytics_/, '').replace(/_/g, '-')
export const BASE = '/api/analytics/v1'

const siteId = () => z.string().uuid().describe('Site ou app (id de GET /sites).')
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

/** Os valores da URL viram o tipo que o campo pede (número, sim/não, lista ou objeto em JSON). */
export function daQuery(schema: z.AnyZodObject, q: URLSearchParams) {
  const forma = schema.shape as Record<string, z.ZodTypeAny>
  const saida: Record<string, unknown> = {}
  for (const [k, v] of q) {
    const t = forma[k] ? base(forma[k]) : undefined
    if (t instanceof z.ZodNumber) saida[k] = v === '' ? undefined : Number(v)
    else if (t instanceof z.ZodBoolean) saida[k] = v === 'true' || v === '1'
    else if (t instanceof z.ZodArray || t instanceof z.ZodObject || t instanceof z.ZodRecord) { try { saida[k] = JSON.parse(v) } catch { throw new AnalyticsError(`${k}: envie em JSON.`) } }
    else saida[k] = v
  }
  return saida
}
function base(t: z.ZodTypeAny): z.ZodTypeAny {
  if (t instanceof z.ZodOptional || t instanceof z.ZodNullable) return base(t.unwrap())
  if (t instanceof z.ZodDefault) return base(t._def.innerType)
  if (t instanceof z.ZodEffects) return base(t.innerType())
  return t
}

// ---------------------------------------------------------------- zod → JSON Schema (o pedaço que as operações usam)

type Json = Record<string, unknown>
export function paraJsonSchema(t: z.ZodTypeAny): Json {
  const d = t.description
  const com = (j: Json) => (d && !j.description ? { ...j, description: d } : j)
  if (t instanceof z.ZodOptional) return com(paraJsonSchema(t.unwrap()))
  if (t instanceof z.ZodNullable) { const j = paraJsonSchema(t.unwrap()); return com({ ...j, nullable: true }) }
  if (t instanceof z.ZodDefault) return com({ ...paraJsonSchema(t._def.innerType), default: t._def.defaultValue() })
  if (t instanceof z.ZodEffects) return com(paraJsonSchema(t.innerType()))
  if (t instanceof z.ZodString) {
    const j: Json = { type: 'string' }
    for (const c of t._def.checks) {
      if (c.kind === 'min') j.minLength = c.value
      else if (c.kind === 'max') j.maxLength = c.value
      else if (c.kind === 'uuid') j.format = 'uuid'
      else if (c.kind === 'url') j.format = 'uri'
      else if (c.kind === 'date') j.format = 'date'
      else if (c.kind === 'regex') j.pattern = c.regex.source
    }
    return com(j)
  }
  if (t instanceof z.ZodNumber) {
    const j: Json = { type: t._def.checks.some(c => c.kind === 'int') ? 'integer' : 'number' }
    for (const c of t._def.checks) { if (c.kind === 'min') j.minimum = c.value; if (c.kind === 'max') j.maximum = c.value }
    return com(j)
  }
  if (t instanceof z.ZodBoolean) return com({ type: 'boolean' })
  if (t instanceof z.ZodLiteral) return com({ const: t.value })
  if (t instanceof z.ZodEnum) return com({ type: 'string', enum: t.options })
  if (t instanceof z.ZodArray) {
    const j: Json = { type: 'array', items: paraJsonSchema(t.element) }
    if (t._def.minLength) j.minItems = t._def.minLength.value
    if (t._def.maxLength) j.maxItems = t._def.maxLength.value
    return com(j)
  }
  if (t instanceof z.ZodRecord) return com({ type: 'object', additionalProperties: paraJsonSchema(t._def.valueType) })
  if (t instanceof z.ZodUnion) return com({ anyOf: (t.options as z.ZodTypeAny[]).map(paraJsonSchema) })
  if (t instanceof z.ZodObject) {
    const forma = t.shape as Record<string, z.ZodTypeAny>
    const req = Object.entries(forma).filter(([, v]) => !v.isOptional()).map(([k]) => k)
    return com({ type: 'object', properties: Object.fromEntries(Object.entries(forma).map(([k, v]) => [k, paraJsonSchema(v)])), ...(req.length ? { required: req } : {}), additionalProperties: false })
  }
  return com({})
}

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
      schema: n === 'site_id' ? { type: 'string', format: 'uuid' } : { type: 'string' }, description: n === 'site_id' ? 'Site ou app (id de GET /sites).' : todos.properties[n]?.description }))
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
