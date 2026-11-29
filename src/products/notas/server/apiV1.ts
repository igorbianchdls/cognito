// API v1 das Notas: achar a operação pelo método e caminho, montar a entrada (caminho, consulta e corpo), executar
// como a pessoa e gerar a especificação OpenAPI das operações (os mesmos esquemas que validam os pedidos).
import { z } from 'zod'
import { documentarTudo } from '@/lib/api/documentar'
import { paraJsonSchema, valoresDaUrl, type Json } from '@/lib/api/esquemas'
import { NotasError, type Contexto } from './db'
import { OPERACOES_NOTAS, type OperacaoNotas } from './operacoes'

export const VERSAO_NOTAS = '1.0.0'
export const BASE_NOTAS = '/api/notas/v1'
/** Comando do CLI: o nome da ferramenta sem notas_ (ou o id da operação), com hífens. */
export const comandoCliNotas = (op: Pick<OperacaoNotas, 'id' | 'ferramenta'>) => (op.ferramenta?.replace(/^notas_/, '') ?? op.id).replace(/[._]/g, '-')

const padroes = OPERACOES_NOTAS.map(op => {
  const nomes: string[] = []
  const re = new RegExp('^' + op.caminho.replace(/\{(\w+)\}/g, (_m, n: string) => { nomes.push(n); return '([^/]+)' }) + '$')
  return { op, re, nomes }
}).sort((a, b) => a.nomes.length - b.nomes.length)

export function acharOperacaoNotas(metodo: string, caminho: string) {
  const fixos = padroes.filter(p => !p.nomes.length && p.re.test(caminho))
  if (fixos.length) { const op = fixos.find(p => p.op.metodo === metodo)?.op; return op ? { op, caminho: {} as Record<string, string> } : 'metodo' as const }
  let existe = false
  for (const p of padroes) {
    const m = p.re.exec(caminho)
    if (!m) continue
    existe = true
    if (p.op.metodo !== metodo) continue
    return { op: p.op, caminho: Object.fromEntries(p.nomes.map((n, i) => [n, decodeURIComponent(m[i + 1])])) }
  }
  return existe ? 'metodo' as const : null
}

/** Valida a entrada (caminho + consulta + corpo) e executa como a pessoa. */
export async function executarOperacaoNotas(op: OperacaoNotas, ctx: Contexto, bruto: { caminho: Record<string, string>; query?: URLSearchParams; corpo?: Record<string, unknown> }, origem: string) {
  const esquema = op.entrada()
  let entrada: Record<string, unknown>
  try { entrada = { ...(bruto.query ? valoresDaUrl(esquema, bruto.query) : {}), ...(bruto.corpo ?? {}), ...bruto.caminho } }
  catch (e) { throw new NotasError(400, (e as Error).message) }
  return op.executar({ ctx, e: esquema.parse(entrada), origem })
}

export function especificacaoNotas(origem = 'https://ottogestao.com.br') {
  const paths: Record<string, Json> = {}
  for (const op of OPERACOES_NOTAS) {
    const noCaminho = [...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1])
    const todos = paraJsonSchema(documentarTudo(op.entrada())) as { properties: Record<string, Json>; required?: string[] }
    const fora = Object.entries(todos.properties).filter(([k]) => !noCaminho.includes(k))
    const req = (todos.required ?? []).filter(k => !noCaminho.includes(k))
    const corpo = op.metodo !== 'GET' && op.metodo !== 'DELETE'
    const parameters: Json[] = [
      ...noCaminho.map(n => ({ name: n, in: 'path', required: true, schema: todos.properties[n] ?? { type: 'string' }, description: (todos.properties[n]?.description as string) ?? 'Identificador.' })),
      ...(corpo ? [] : fora.map(([k, s]) => ({ name: k, in: 'query', required: req.includes(k), schema: s, description: s.description }))),
      ...(op.escopo === 'escrita' ? [{ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 200 },
        description: 'Identifica o pedido: repetir com a mesma chave devolve a mesma resposta (Idempotent-Replayed: true) em vez de gravar de novo.' }] : []),
    ]
    paths[op.caminho] = { ...(paths[op.caminho] ?? {}), [op.metodo.toLowerCase()]: {
      operationId: op.id, summary: op.titulo, description: op.descricao + (op.impacto ? ' (No conector do Claude/ChatGPT, pede confirmação antes.)' : ''), tags: [op.grupo],
      'x-escopo': `notas:${op.escopo}`, 'x-cli': comandoCliNotas(op), ...(op.ferramenta ? { 'x-ferramenta-mcp': op.ferramenta } : {}),
      security: [{ chave: [`notas:${op.escopo}`] }, { sessao: [] }], parameters,
      ...(corpo ? { requestBody: { required: req.length > 0, content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(fora), ...(req.length ? { required: req } : {}), additionalProperties: false } } } } } : {}),
      responses: { 200: { description: 'Resultado em JSON.' }, ...Object.fromEntries([400, 401, 403, 404, 409, 429].map(s => [s, { $ref: '#/components/responses/Erro' }])) },
    } }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Otto Notas API', version: VERSAO_NOTAS, description: 'Páginas, bases de dados, comentários, histórico, compartilhamento e artefatos das Notas do Otto. '
      + 'Autentique com uma chave (Analytics → API e chaves, escopos notas:leitura e notas:escrita) no cabeçalho Authorization: Bearer otto_sk_…: a chave age como quem a criou (Particular, acesso restrito e convites valem). '
      + 'Conteúdo em Markdown na entrada e na saída; as gravações entram no documento colaborativo, sem derrubar quem está editando. Gravações aceitam Idempotency-Key. Erros: { "erro": "mensagem" }.' },
    servers: [{ url: origem + BASE_NOTAS }],
    components: {
      securitySchemes: { chave: { type: 'http', scheme: 'bearer', bearerFormat: 'otto_sk_…', description: 'Chave de API da empresa.' }, sessao: { type: 'apiKey', in: 'cookie', name: '__session', description: 'Login do navegador.' } },
      responses: { Erro: { description: 'Erro com mensagem.', content: { 'application/json': { schema: { type: 'object', properties: { erro: { type: 'string' } }, required: ['erro'] } } } } },
    },
    paths,
  }
}

export const entradaDocumentada = (op: OperacaoNotas) => documentarTudo(op.entrada()) as z.AnyZodObject
