// Especificação OpenAPI 3.1 da API v1 do ERP, gerada do registro de operações (os mesmos esquemas que as rotas validam).
import { documentarTudo } from '@/lib/api/documentar'
import { paraJsonSchema, type Json } from '@/lib/api/esquemas'
import { OPERACOES_ERP, corpoDe, type OperacaoErp } from './operacoes'

export const VERSAO_ERP = '1.0.0'
export const BASE_ERP = '/api/erp/v1'
/** Comando do CLI: o id da operação com hífens (ex.: vendas.confirmar → vendas-confirmar). */
export const comandoCliErp = (op: Pick<OperacaoErp, 'id'>) => op.id.replace(/[._]/g, '-')

export async function especificacaoErp(origem = 'https://ottogestao.com.br') {
  const paths: Record<string, Json> = {}
  for (const op of OPERACOES_ERP) {
    const noCaminho = [...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1])
    const params = op.parametros ? paraJsonSchema(documentarTudo(op.parametros())) as { properties: Record<string, Json>; required?: string[] } : { properties: {}, required: [] }
    const parameters: Json[] = [
      ...noCaminho.map(n => ({ name: n, in: 'path', required: true, schema: params.properties[n] ?? { type: 'string' }, description: (params.properties[n]?.description as string | undefined) ?? 'Identificador.' })),
      ...Object.entries(params.properties).filter(([k]) => !noCaminho.includes(k)).map(([k, s]) => ({ name: k, in: 'query', required: (params.required ?? []).includes(k), schema: s, description: s.description })),
    ]
    if (op.escopo === 'escrita') parameters.push({ name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 200, pattern: '^[A-Za-z0-9:._-]+$' },
      description: 'Identifica o pedido: repetir com a mesma chave devolve a mesma resposta (cabeçalho Idempotent-Replayed: true) em vez de gravar de novo. Recomendada em toda gravação.' })
    if (op.id.startsWith('titulos.alterar') || op.id.startsWith('titulos.excluir')) parameters.push({ name: 'If-Match', in: 'header', required: true, schema: { type: 'string' }, description: 'O ETag recebido na leitura do título.' })
    const corpo = await corpoDe(op)
    paths[op.caminho] = { ...(paths[op.caminho] ?? {}), [op.metodo.toLowerCase()]: {
      operationId: op.id, summary: op.titulo, description: op.descricao + (op.capacidade ? ` Perfil: ${op.capacidade}.` : ''), tags: [op.grupo],
      'x-escopo': `erp:${op.escopo}`, 'x-cli': comandoCliErp(op), ...(op.ferramenta ? { 'x-ferramenta-mcp': op.ferramenta.nome } : {}), ...(op.capacidade ? { 'x-capacidade': op.capacidade } : {}),
      security: [{ chave: [`erp:${op.escopo}`] }, { sessao: [] }], parameters,
      ...(corpo ? { requestBody: { required: true, content: { 'application/json': { schema: paraJsonSchema(documentarTudo(corpo)) } } } } : {}),
      responses: { 200: { description: op.arquivo ? 'O arquivo (PDF, CSV ou XML).' : 'Resultado em JSON.' }, 201: { description: 'Criado.' },
        ...Object.fromEntries([400, 401, 403, 404, 409, 422, 428, 429].map(s => [s, { $ref: '#/components/responses/Erro' }])) },
    } }
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Otto ERP API', version: VERSAO_ERP, description: 'Cadastros, vendas, orçamentos, ordens de serviço, contratos, compras, estoque, financeiro, conciliação, planejamento, NFS-e (simulada) e relatórios do ERP do Otto. '
      + 'Autentique com uma chave (Analytics → API e chaves, escopos erp:leitura e erp:escrita) no cabeçalho Authorization: Bearer otto_sk_…. A chave age como quem a criou, com o perfil dessa pessoa (capacidades) e só na empresa em que foi criada. '
      + 'Gravações aceitam Idempotency-Key. Alterações usam a versão lida (expectedVersion) ou o ETag (If-Match) e respondem 409 VERSION_CONFLICT se alguém alterou antes. Períodos fechados respondem 409 PERIOD_CLOSED. '
      + 'Erros: { "error": { "code", "message", "details" } }. As mesmas operações existem no conector do Claude/ChatGPT (x-ferramenta-mcp) e no CLI (x-cli).' },
    servers: [{ url: origem + BASE_ERP }],
    components: {
      securitySchemes: { chave: { type: 'http', scheme: 'bearer', bearerFormat: 'otto_sk_…', description: 'Chave de API da empresa.' }, sessao: { type: 'apiKey', in: 'cookie', name: '__session', description: 'Login do navegador.' } },
      responses: { Erro: { description: 'Erro com código e mensagem.', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'object', properties: {
        code: { type: 'string', description: 'Código estável (VALIDATION_ERROR, ACCESS_DENIED, VERSION_CONFLICT, PERIOD_CLOSED, IDEMPOTENCY_CONFLICT…).' }, message: { type: 'string' }, details: {} }, required: ['code', 'message'] } } } } } } },
    },
    paths,
  }
}

/** Acha a operação de um método e caminho; caminhos sem parâmetro têm preferência (ex.: /vendas/catalogos antes de /vendas/{id}). */
const padroes = OPERACOES_ERP.map(op => {
  const nomes: string[] = []
  const re = new RegExp('^' + op.caminho.replace(/\{(\w+)\}/g, (_m, n: string) => { nomes.push(n); return '([^/]+)' }) + '$')
  return { op, re, nomes }
}).sort((a, b) => a.nomes.length - b.nomes.length)
export function acharOperacaoErp(metodo: string, caminho: string) {
  let existe = false
  // Um caminho fixo que existe (ex.: /vendas/catalogos) não cai num caminho com parâmetro (/vendas/{id}) por outro método.
  const fixos = padroes.filter(p => !p.nomes.length && p.re.test(caminho))
  if (fixos.length) { const op = fixos.find(p => p.op.metodo === metodo)?.op; return op ? { op, caminho: {} } : 'metodo' as const }
  for (const p of padroes) {
    const m = p.re.exec(caminho)
    if (!m) continue
    existe = true
    if (p.op.metodo !== metodo) continue
    return { op: p.op, caminho: Object.fromEntries(p.nomes.map((n, i) => [n, decodeURIComponent(m[i + 1])])) }
  }
  return existe ? 'metodo' as const : null
}
