// Configurações › IA e chat: toda gravação do ERP no chat tem área e peso, a decisão segue nível, exceção por área e
// mínimo da empresa, e a ação grava direto só quando pode (sem avisos e sem somente_previa).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { actionTools } from '../../src/products/mcpcore/domains/erp/actions/catalog'
import { tools } from '../../src/products/mcpcore/domains/erp/tools/catalog'
import { classificarGravacao, precisaPrevia, normalizarPreferencia, normalizarPiso, nivelEfetivo } from '../../src/products/mcpcore/shared/confirmacoes'
import { executeTool, executionDependencies, type ExecutionDependencies } from '../../src/products/mcpcore/application/executeTool'
import { ERP_CAPABILITIES } from '../../src/products/erp/shared/professionalContracts'
import type { PluginPrincipal } from '../../src/products/mcpcore/shared/contracts'
import type { PluginConfig } from '../../src/products/mcpcore/hosts/chatgpt/config'

let falhas = 0
async function check(nome: string, fn: () => unknown) {
  try { await fn(); console.log('ok  ', nome) } catch (e) { falhas++; console.error('FALHA', nome, '\n', e) }
}
// Fluxos em lote revisam item a item e continuam sempre com prévia.
const FLUXOS = new Set(['conciliar_movimentacao', 'classificar_despesas', 'emitir_notas_lote', 'continuar_operacao_fluxo'])

async function main() {
await check('Toda gravação do ERP no chat tem área e peso', () => {
  const semClasse: string[] = []
  for (const a of actionTools) for (const tipo of a.kinds) if (!classificarGravacao(a.name, tipo)) semClasse.push(`${a.name}/${tipo}`)
  for (const t of tools) if (t.write && !FLUXOS.has(t.name) && !classificarGravacao(t.name)) semClasse.push(t.name)
  assert.deepEqual(semClasse, [])
})

await check('Peso por tipo: cancelar e encerrar contam como exclusão', () => {
  assert.deepEqual(classificarGravacao('alterar_orcamento', 'cancelar_orcamento'), { area: 'exclusoes', peso: 'sensivel' })
  assert.deepEqual(classificarGravacao('alterar_orcamento', 'aprovar_orcamento'), { area: 'comercial', peso: 'efeito' })
  assert.deepEqual(classificarGravacao('alterar_contrato', 'encerrar_contrato'), { area: 'exclusoes', peso: 'sensivel' })
  assert.equal(classificarGravacao('emitir_notas_lote'), null)
})

await check('Decisão por nível, exceção por área e mínimo da empresa', () => {
  const rascunho = classificarGravacao('criar_venda')!, efeito = classificarGravacao('confirmar_venda')!, sensivel = classificarGravacao('emitir_nota_servico')!
  const p = (nivel: string, areas = {}) => normalizarPreferencia({ nivel, areas })
  // Padrão (sem nada salvo) é equilibrado.
  assert.deepEqual([rascunho, efeito, sensivel].map(c => precisaPrevia(c, null, null)), [false, true, true])
  assert.deepEqual([rascunho, efeito, sensivel].map(c => precisaPrevia(c, p('cuidadoso'), null)), [true, true, true])
  assert.deepEqual([rascunho, efeito, sensivel].map(c => precisaPrevia(c, p('direto'), null)), [false, false, true])
  // Exceção: direto no geral, cuidadoso no comercial.
  assert.equal(precisaPrevia(rascunho, p('direto', { comercial: 'cuidadoso' }), null), true)
  // O mínimo da empresa vence a escolha da pessoa.
  assert.equal(nivelEfetivo('fiscal', p('direto'), { fiscal: true }), 'cuidadoso')
  assert.equal(precisaPrevia(classificarGravacao('criar_nota_servico')!, p('direto'), normalizarPiso({ fiscal: true })), true)
  // Valores desconhecidos são descartados.
  assert.deepEqual(normalizarPreferencia({ nivel: 'tudo', areas: { fiscal: 'x', estoque: 'direto', outra: 'direto' } }), { nivel: 'equilibrado', areas: { estoque: 'direto' } })
  assert.deepEqual(normalizarPiso({ fiscal: true, estoque: 'sim', outra: true }), { fiscal: true })
  // Ferramenta fora da política sempre pede.
  assert.equal(precisaPrevia(null, p('direto'), null), true)
})

const config: PluginConfig = { integration: 'chatgpt', resource: 'http://localhost:3187/api/mcp', metadataUrl: 'http://localhost:3187/.well-known/oauth-protected-resource/api/mcp',
  issuer: 'https://test.clerk.accounts.dev', scope: 'erp:read', clientIds: ['client_test'], origins: ['http://localhost:3187'], toolTimeoutMs: 1000, requestsPerMinute: 60 }
const principal: PluginPrincipal = { userId: 1, clerkUserId: 'user_1', clientId: 'client_test', scopes: ['erp:read', 'erp:write'],
  companies: [{ id: 1, name: 'Empresa um', profile: 'administrador', capabilities: [...ERP_CAPABILITIES] }] }
const draft = (avisos: string[] = []) => ({ rascunho_id: randomUUID(), empresa_id: 1, status: 'pending' as const, registro_id: null, alvo: null, avisos,
  criado_em: new Date().toISOString(), expira_em: new Date().toISOString(), proposta: { tipo: 'venda', dados: {} } })
function deps(previa: boolean, avisos: string[] = []) {
  const chamadas = { executadas: 0, perguntas: [] as string[] }
  const d: ExecutionDependencies = { ...executionDependencies, reserve: async () => randomUUID(), finish: async () => undefined, actions: {
    prepare: async () => draft(avisos) as never,
    execute: async (_p, _c, id) => { chamadas.executadas++; return { ...draft(), rascunho_id: id, status: 'saved', registro_id: '9' } as never },
    precisaPrevia: async (_p, _c, tool, tipo) => { chamadas.perguntas.push(`${tool}/${tipo}`); return previa },
  } }
  return { d, chamadas }
}
const venda = { chave_operacao: randomUUID(), tipo: 'venda', dados: { cliente_id: 1, data_venda: '2026-10-01', data_vencimento: '2026-10-31', itens: [{ tipo: 'produto', item_id: 2, quantidade: 1, valor_unitario: 10 }] } }
const dados = (r: Awaited<ReturnType<typeof executeTool>>) => (r.structuredContent as { data: Record<string, unknown> }).data

await check('Pessoa que permite grava direto na primeira chamada', async () => {
  const { d, chamadas } = deps(false)
  const r = dados(await executeTool(principal, 'criar_venda', venda, config, d))
  assert.equal(r.etapa, 'executado'); assert.equal(r.sem_previa, true); assert.equal(r.status, 'saved'); assert.equal(chamadas.executadas, 1)
  assert.deepEqual(chamadas.perguntas, ['criar_venda/venda'])
})
await check('Prévia quando a pessoa quer, quando há avisos ou com somente_previa', async () => {
  for (const [d, args] of [[deps(true), venda], [deps(false, ['Cliente com título vencido']), venda], [deps(false), { ...venda, somente_previa: true }]] as const) {
    const r = dados(await executeTool(principal, 'criar_venda', args, config, d.d))
    assert.equal(r.etapa, 'previa'); assert.equal(d.chamadas.executadas, 0); assert.ok(r.confirmar)
  }
})
await check('somente_previa não vale junto com rascunho_id', async () => {
  const r = await executeTool(principal, 'criar_venda', { rascunho_id: randomUUID(), somente_previa: true }, config, deps(false).d)
  assert.equal(r.isError, true)
})

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('Confirmações da IA: tudo certo')
process.exit(0)
}
void main()
