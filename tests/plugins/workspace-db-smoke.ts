// CRM (crm_) tools against a real Postgres with the inbox/crm schemas and their policies.
//   WORKSPACE_TEST_DB_URL=postgres://postgres:pg@localhost/mkt pnpm plugins:workspace-db-smoke
// The database needs the Supabase stubs and the migrations (tests/base/test-db.sh). Storage and Meta are fakes; nothing external is called.
import assert from 'node:assert/strict'
import pg from 'pg'
import { executeWorkspace, type WorkspaceDependencies } from '../../src/products/mcpcore/domains/workspace/executeTool'
import type { PluginConfig } from '../../src/products/mcpcore/shared/config'
import type { PluginCompany, PluginPrincipal } from '../../src/products/mcpcore/shared/contracts'

const url = process.env.WORKSPACE_TEST_DB_URL
if (!url) { console.log(JSON.stringify({ status: 'skipped', reason: 'WORKSPACE_TEST_DB_URL não definido' })); process.exit(0) }
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abcdefghijklmnopqrst.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const config: PluginConfig = { integration: 'chatgpt', resource: 'https://app.example.com/api/mcp', issuer: 'https://clerk.example.com', metadataUrl: 'https://app.example.com/.well-known/oauth-protected-resource',
  scope: 'erp:read', clientIds: ['t'], origins: [], toolTimeoutMs: 15000, requestsPerMinute: 60 }
const company = (id: number) => ({ id, name: 'Empresa ' + id, profile: 'admin', capabilities: [] }) as unknown as PluginCompany
const person = (clerkUserId: string, companies = [company(1)], scopes = ['erp:read', 'erp:write']): PluginPrincipal => ({ userId: 1, clerkUserId, clientId: 't', scopes, companies })
const owner = person('u_owner'), viewer = person('u_viewer'), stranger = person('u_owner', [company(2)])

// ---------- fakes ----------
const box = (type: string, ...parts: Buffer[]) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]) }
function mp4(seconds: number) {
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16)
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(1080 * 65536, 76); tkhd.writeUInt32BE(1920 * 65536, 80)
  return Buffer.concat([box('ftyp', Buffer.from('isom\0\0\0\0isom', 'latin1')), box('moov', box('mvhd', mvhd), box('trak', box('tkhd', tkhd)))])
}
const storageCalls: { method: string; url: string; body?: string }[] = []
const storage: WorkspaceDependencies['storage'] = {
  download: async () => ({ bytes: mp4(20), name: 'video-loja.mp4' }),
  send: (async (target: string, init?: RequestInit) => {
    storageCalls.push({ method: init?.method ?? 'GET', url: String(target), body: typeof init?.body === 'string' ? init.body : undefined })
    if (String(target).includes('/object/sign/')) return new Response(JSON.stringify({ signedURL: '/object/sign/drive/x?token=abc' }), { status: 200 })
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch,
}
const deps: WorkspaceDependencies = { storage, connect: async () => { const c = new pg.Client({ connectionString: url }); await c.connect(); return { query: (s: string, p?: unknown[]) => c.query(s, p as unknown[]), release: () => { void c.end() } } } }
const audit = { reserve: async () => crypto.randomUUID(), finish: async () => undefined } as unknown as Parameters<typeof executeWorkspace>[5]

type Result = { ok: boolean; code?: string; message?: string; data: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(name: string, args: Record<string, unknown>, who = owner, d = deps): Promise<Result> {
  const r = await executeWorkspace(who, name, args, config, d, audit)
  return JSON.parse((r.content[0] as { text: string }).text)
}
async function ok(name: string, args: Record<string, unknown>, who = owner, d = deps) { const r = await call(name, args, who, d); assert(r.ok, `${name}: ${r.code} ${r.message}`); return r.data }
async function fails(name: string, args: Record<string, unknown>, code: string, who = owner, d = deps) { const r = await call(name, args, who, d); assert(!r.ok, `${name} deveria falhar`); assert.equal(r.code, code, `${name}: ${r.message}`); return r }
const checks: string[] = []
async function check(name: string, fn: () => Promise<void>) { await fn(); checks.push(name); console.log('PASS', name) }

async function main() {
  const admin = new pg.Client({ connectionString: url }); await admin.connect()

  // ---------- CRM ----------
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const { createTestChannel } = await import('../../src/products/crm/server/atendimento/actions')
  const inboxPool = new pg.Pool({ connectionString: url, max: 3 })
  const metaCalls: string[] = []
  const inbox = { db: makeDb(() => inboxPool), send: (async (u: string) => { metaCalls.push(String(u)); return new Response('{}') }) as unknown as typeof fetch }
  const withInbox = { ...deps, inbox }
  await admin.query("DELETE FROM crm.channels WHERE workspace_id = 'org_A'; DELETE FROM crm.contacts WHERE workspace_id = 'org_A'; DELETE FROM crm.tags WHERE workspace_id = 'org_A'; DELETE FROM crm.quick_replies WHERE workspace_id = 'org_A'")
  let convId = '', contactId = '', channelId = ''

  await check('CRM: resumo, conversas, ler, simular cliente e responder pelo canal de teste (com confirmação)', async () => {
    channelId = (await createTestChannel({ userId: 'u_owner', orgId: 'org_A' }, 'Teste', { db: inbox.db })).id
    await ok('crm_simular_mensagem', { id: channelId, nome_cliente: 'Maria', texto: 'Tem o tênis 38?' }, owner, withInbox)
    const r = await ok('crm_resumo', {}, owner, withInbox)
    assert.deepEqual([r.conversas.abertas, r.conversas.sem_responsavel, r.conversas.com_nao_lidas], [2, 2, 2])
    const list = (await ok('crm_listar_conversas', { busca: 'maria' }, owner, withInbox)).conversas
    assert.equal(list.length, 1); convId = list[0].id; contactId = list[0].contato_id
    assert.deepEqual([list[0].contato, list[0].pode_responder, list[0].nao_lidas], ['Maria', true, 1])
    const previa = await ok('crm_responder', { id: convId, texto: 'Temos!' }, owner, withInbox)
    assert.equal(previa.precisa_confirmar, true, 'sem confirmado: só a prévia, nada enviado')
    const sent = await ok('crm_responder', { id: convId, texto: 'Temos sim!', confirmado: true }, owner, withInbox)
    assert.equal(sent.situacao, 'entregue'); assert.equal(metaCalls.length, 0, 'canal de teste não chama a Meta')
    const read = await ok('crm_ler_conversa', { id: convId }, owner, withInbox)
    assert.deepEqual(read.mensagens.map((x: { de: string; texto: string }) => [x.de, x.texto]), [['cliente', 'Tem o tênis 38?'], ['empresa', 'Temos sim!']])
    await fails('crm_responder', { id: convId, texto: 'x', confirmado: true }, 'ACCESS_DENIED', viewer, withInbox)
    await fails('crm_listar_conversas', {}, 'ACCESS_DENIED', stranger, withInbox)
  })

  await check('CRM: janela de 24 h, nota, responsável, situação, contato, etiquetas e respostas rápidas', async () => {
    await admin.query(`UPDATE crm.channels SET kind = 'whatsapp', external_id = 'PN-test-' || id WHERE id = $1`, [channelId])
    await admin.query(`UPDATE crm.conversations SET last_inbound_at = now() - interval '30 hours' WHERE id = $1`, [convId])
    const closed = await fails('crm_responder', { id: convId, texto: 'oi', confirmado: true }, 'INVALID_STATE', owner, withInbox)
    assert.match(closed.message!, /24 horas/); assert.equal(metaCalls.length, 0)
    await ok('crm_nota_interna', { id: convId, texto: 'Pediu desconto' }, owner, withInbox)
    assert.equal((await admin.query('SELECT author FROM crm.notes WHERE conversation_id = $1', [convId])).rows[0].author, 'u_owner')
    assert.equal((await ok('crm_atualizar_conversa', { id: convId, responsavel: 'eu' })).e_voce, true)
    assert.equal((await ok('crm_listar_conversas', { responsavel: 'eu' })).conversas.length, 1)
    await ok('crm_atualizar_conversa', { id: convId, responsavel: 'u_member', situacao: 'encerrada', marcar_lida: true })
    assert.equal((await ok('crm_listar_conversas', { situacao: 'encerrada' })).conversas[0].nao_lidas, undefined)
    await ok('crm_criar_etiqueta', { nome: 'Lead quente', cor: '#ef4444' })
    await fails('crm_criar_etiqueta', { nome: 'lead quente' }, 'ALREADY_EXISTS')
    assert.deepEqual((await ok('crm_etiquetar', { id: contactId, colocar: ['lead quente'] })).etiquetas, ['Lead quente'])
    await fails('crm_etiquetar', { id: contactId, colocar: ['Inexistente'] }, 'NOT_FOUND')
    await ok('crm_alterar_contato', { id: contactId, telefone: '11 98888-7777', campos: { cidade: 'Campinas' } })
    const novo = await ok('crm_criar_contato', { nome: 'João', email: 'JOAO@x.com' })
    await fails('crm_criar_contato', { nome: 'Outro João', email: 'joao@x.com' }, 'ALREADY_EXISTS')
    const ficha = await ok('crm_ler_contato', { id: contactId })
    assert.deepEqual([ficha.telefone, ficha.campos, ficha.etiquetas, ficha.conversas.length], ['+5511988887777', { cidade: 'Campinas' }, ['Lead quente'], 1])
    assert.equal((await ok('crm_buscar_contatos', { etiqueta: 'Lead quente' })).contatos.length, 1)
    assert.equal((await ok('crm_buscar_contatos', { busca: 'joao@x' })).contatos[0].id, novo.contato_id)
    await ok('crm_salvar_resposta_rapida', { atalho: '/pix', texto: 'Chave: CNPJ' }); await ok('crm_salvar_resposta_rapida', { atalho: 'pix', texto: 'Chave nova' })
    assert.deepEqual((await ok('crm_listar_respostas_rapidas', {})).respostas.map((x: { atalho: string; texto: string }) => [x.atalho, x.texto]), [['pix', 'Chave nova']])
    assert.equal((await ok('crm_listar_canais', {})).canais[0].tipo, 'WhatsApp')
    assert.equal((await ok('crm_listar_etiquetas', {})).etiquetas[0].contatos, 1)
    await fails('crm_nota_interna', { id: convId, texto: 'x' }, 'ACCESS_DENIED', viewer)
    await fails('crm_simular_mensagem', { id: channelId, texto: 'x' }, 'INVALID_STATE', owner, withInbox)
  })

  await check('CRM: relatório, negócios, atividades, segmentos, disparos, automações, base de conhecimento e sugestão de IA', async () => {
    await admin.query("DELETE FROM crm.pipelines WHERE workspace_id = 'org_A'; DELETE FROM crm.segments WHERE workspace_id = 'org_A'; DELETE FROM crm.kb_articles WHERE workspace_id = 'org_A'; DELETE FROM crm.tasks WHERE workspace_id = 'org_A'")
    const rel = await ok('crm_relatorio', {}, owner, withInbox)
    assert(rel.atendimento.conversas_novas >= 2 && rel.periodo.de < rel.periodo.ate)
    await fails('crm_relatorio', { de: '2026-12-01', ate: '2026-01-01' }, 'INVALID_INPUT', owner, withInbox)
    await fails('crm_criar_negocio', { titulo: 'x' }, 'NOT_FOUND')
    const { rows: [p] } = await admin.query("INSERT INTO crm.pipelines (workspace_id, name) VALUES ('org_A', 'Vendas') RETURNING id")
    await admin.query(`INSERT INTO crm.pipeline_stages (workspace_id, pipeline_id, name, kind, position) VALUES ('org_A', $1, 'Lead', 'aberto', 0), ('org_A', $1, 'Ganho', 'ganho', 1)`, [p.id])
    const deal = await ok('crm_criar_negocio', { titulo: 'Tênis da Maria', valor: 350, contato_id: contactId, responsavel: 'eu' })
    assert.equal((await ok('crm_listar_negocios', {})).valor_total, 350)
    await ok('crm_alterar_negocio', { id: deal.negocio_id, etapa: 'ganho' })
    const won = (await ok('crm_listar_negocios', { situacao: 'ganho' })).negocios
    assert.deepEqual([won.length, won[0].responsavel_id, !!won[0].fechado_em], [1, 'u_owner', true])
    await fails('crm_alterar_negocio', { id: deal.negocio_id, etapa: 'Inexistente' }, 'NOT_FOUND')
    const t = await ok('crm_criar_atividade', { tipo: 'ligacao', titulo: 'Ligar para a Maria', inicio: '2020-01-01T10:00:00-03:00', contato_id: contactId, negocio_id: deal.negocio_id })
    assert.equal((await ok('crm_listar_atividades', { situacao: 'atrasadas', responsavel: 'eu' })).atividades[0].id, t.atividade_id)
    await ok('crm_alterar_atividade', { id: t.atividade_id, concluida: true, resultado: 'Vai comprar' })
    assert.equal((await ok('crm_listar_atividades', {})).atividades.length, 0)
    await admin.query(`INSERT INTO crm.segments (workspace_id, name, rules) VALUES ('org_A', 'Maria e cia', '{"condicoes":[{"campo":"negocio","op":"ganho"}]}')`)
    const seg = (await ok('crm_listar_segmentos', {})).segmentos[0]
    assert.deepEqual([seg.nome, seg.contatos, seg.regras], ['Maria e cia', 1, ['Tem negócio ganho']])
    assert.deepEqual((await ok('crm_listar_disparos', {})).disparos, [])
    assert.deepEqual((await ok('crm_listar_automacoes', {})).automacoes, [])
    await fails('crm_salvar_artigo', { titulo: 'x', texto: 'y' }, 'ACCESS_DENIED', viewer)
    await ok('crm_salvar_artigo', { titulo: 'Trocas', texto: 'Trocamos em até 7 dias com a etiqueta.' })
    assert.equal((await ok('crm_buscar_conhecimento', { busca: 'posso trocar o tênis?' })).artigos[0].title, 'Trocas')
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY
    const r = await call('crm_sugerir_resposta', { id: convId }, owner, withInbox)
    assert(!r.ok && /ainda não foi ligada/.test(r.message ?? ''), 'IA desligada sem a chave')
    if (key) process.env.ANTHROPIC_API_KEY = key
    await fails('crm_relatorio', {}, 'ACCESS_DENIED', stranger, withInbox)
    await admin.query("DELETE FROM crm.deals WHERE workspace_id = 'org_A'; DELETE FROM crm.pipelines WHERE workspace_id = 'org_A'")
  })
  await inboxPool.end()

  await admin.end()
  console.log(JSON.stringify({ status: 'passed', checks: checks.length }))
}
main().catch(error => { console.error(error); process.exit(1) })
