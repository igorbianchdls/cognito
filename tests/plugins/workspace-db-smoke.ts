// Drive and Analytics tools against a real Postgres with the drive/analytics schemas and their policies.
//   WORKSPACE_TEST_DB_URL=postgres://postgres:pg@localhost/mkt pnpm plugins:workspace-db-smoke
// The database needs the Supabase stubs and the migrations editor_schema, editor_social_roles, drive_schema,
// analytics_schema, analytics_goals and inbox_schema. Storage, downloads and BigQuery are fakes; nothing external is called.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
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
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
const sqls: { sql: string; params: Record<string, string> }[] = []
const bqEnv = { GCP_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'sa@proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'proj' }) }
// A column is numeric when every value in it is a number (like BigQuery would type it).
const answer = (fields: string[], rows: unknown[][]) => ({ jobComplete: true, schema: { fields: fields.map((name, i) => ({ name, type: rows.length && rows.every(r => r[i] !== null && /^-?\d+(\.\d+)?$/.test(String(r[i]))) ? 'INTEGER' : 'STRING' })) }, rows: rows.map(r => ({ f: r.map(v => ({ v })) })) })
const bigquery: WorkspaceDependencies['bigquery'] = {
  env: bqEnv,
  send: (async (input: string, init?: RequestInit) => {
    const u = String(input), method = init?.method ?? 'GET'
    const reply = (status: number, data: object) => new Response(JSON.stringify(data), { status })
    if (u.includes('oauth2')) return reply(200, { access_token: 'tok', expires_in: 3600 })
    if (method === 'GET') return reply(200, {})
    if (!u.endsWith('/queries')) return reply(200, {})
    const body = JSON.parse(String(init?.body)) as { query: string; queryParameters: { name: string; parameterValue: { value: string } }[] }
    sqls.push({ sql: body.query, params: Object.fromEntries(body.queryParameters.map(p => [p.name, p.parameterValue.value])) })
    const q = body.query
    if (q.includes('AS ultimo, COUNT(*) AS eventos')) return reply(200, answer(['ultimo', 'eventos'], [['2026-11-22T10:00:00Z', '120']]))
    if (q.includes('usuarios_identificados')) return reply(200, answer(['visitantes', 'sessoes', 'paginas_vistas', 'eventos', 'usuarios_identificados'], [['50', '60', '200', '260', '3']]))
    if (q.includes(' AS dia,')) return reply(200, answer(['dia', 'visitantes', 'sessoes', 'paginas_vistas'], [['2026-11-21', '20', '25', '80'], ['2026-11-22', '30', '35', '120']]))
    if (q.includes('evento_escolhido')) return reply(200, answer(['visitantes', 'sessoes', 'paginas_vistas', 'eventos', 'evento_escolhido'], [['50', '60', '200', '260', '5']]))
    if (q.includes('AS periodo') && q.includes('AS grupo')) return reply(200, answer(['periodo', 'grupo', 'valor'], [['2026-11-21', 'instagram', '12'], ['2026-11-21', 'Outros', '3']]))
    if (q.includes('AS periodo')) return reply(200, answer(['periodo', 'valor'], [['2026-11-21', '12'], ['2026-11-22', '18']]))
    if (q.includes('AS conversoes')) return reply(200, answer(['fonte', 'meio', 'campanha', 'visitantes', 'sessoes', 'conversoes'], [['instagram', 'social', 'natal', '40', '50', '5']]))
    if (q.includes('AS taxa') || q.includes('COUNTIF(ordem = 1) AS entradas, COUNTIF(seguinte IS NULL) AS saidas FROM pv GROUP')) return reply(200, answer(['pagina', 'visualizacoes', 'visitantes', 'entradas', 'saidas'], [['/precos', '100', '60', '40', '30']]))
    if (q.includes('AS valor, COUNT(*) AS total')) return reply(200, answer(['valor', 'total', 'visitantes'], [['assinou', '5', '5']]))
    if (q.includes('AS coorte')) return reply(200, answer(['coorte', 'semana', 'pessoas', 'tamanho'], [['2026-11-02', '0', '10', '10'], ['2026-11-02', '1', '4', '10']]))
    if (q.includes(' AS p1')) return reply(200, answer(['p1', 'p2', 'vezes'], [['/precos', '/assinar', '7']]))
    if (q.includes('TO_JSON_STRING(properties) AS p FROM')) return reply(200, answer(['p'], [['{"plano":"pro","valor":99}'], ['{"plano":"basico","valor":49}']]))
    if (q.includes('AS paginas_vistas, FORMAT_TIMESTAMP')) return reply(200, answer(['eventos', 'paginas_vistas', 'ultimo', 'enderecos'], [['0', '0', null, '']]))
    return reply(200, answer(['quando', 'evento'], []))
  }) as unknown as typeof fetch,
}
const deps: WorkspaceDependencies = { storage, bigquery, connect: async () => { const c = new pg.Client({ connectionString: url }); await c.connect(); return { query: (s: string, p?: unknown[]) => c.query(s, p as unknown[]), release: () => { void c.end() } } } }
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
  await admin.query('DELETE FROM drive.files; DELETE FROM drive.folders; DELETE FROM drive.drives; DELETE FROM drive.favorites; DELETE FROM analytics.properties')
  let driveId = '', folderId = '', sub = '', fileId = '', other = ''

  await check('Drive: criar drive e pastas, trazer arquivo de link, listar e buscar', async () => {
    driveId = (await ok('drive_criar_drive', { nome: 'Marketing' })).drive.id
    other = (await ok('drive_criar_drive', { nome: 'Produtos' })).drive.id
    folderId = (await ok('drive_criar_pasta', { drive_id: driveId, nome: 'Reels', etiquetas: ['Reels'] })).pasta.id
    sub = (await ok('drive_criar_pasta', { pasta_pai_id: folderId, nome: 'Natal' })).pasta.id
    const f = (await ok('drive_trazer_de_link', { url: 'https://cdn.example.com/video-loja.mp4', pasta_id: sub, nome: 'Loja natal' })).arquivo
    fileId = f.id; assert.deepEqual([f.tipo, f.duracao_s, f.largura], ['video', 20, 1080])
    const drives = (await ok('drive_listar_drives', {})).drives
    assert.deepEqual(drives.map((d: { nome: string; arquivos: number }) => [d.nome, d.arquivos]), [['Marketing', 1], ['Produtos', 0]])
    const root = await ok('drive_listar_pasta', { drive_id: driveId }); assert.deepEqual(root.pastas.map((p: { nome: string }) => p.nome), ['Reels'])
    const inSub = await ok('drive_listar_pasta', { pasta_id: sub }); assert.equal(inSub.arquivos[0].id, fileId)
    assert.equal((await ok('drive_buscar', { busca: 'natal', tipo: 'video' })).arquivos.length, 1)
    assert.equal((await ok('drive_buscar', { etiqueta: 'Reels', tipo: 'pasta' })).pastas.length, 1)
    await fails('drive_criar_pasta', { nome: 'x' }, 'INVALID_INPUT')
  })

  await check('Drive: link temporário, organizar (mover pasta entre drives, renomear, favoritar) e uso', async () => {
    const v = await ok('drive_ver_arquivo', { arquivo_id: fileId, baixar: true })
    assert.match(v.link_temporario, /^https:\/\/abcdefghijklmnopqrst\.supabase\.co\/storage\/v1\/object\/sign\/drive\/x\?token=abc&download=/)
    assert.equal(v.arquivo.drive, 'Marketing')
    await fails('drive_organizar', { mudancas: [{ item: { tipo: 'pasta', id: folderId }, mover_para_pasta_id: sub }] }, 'INVALID_INPUT')
    await ok('drive_organizar', { mudancas: [{ item: { tipo: 'pasta', id: folderId }, mover_para_drive_id: other, novo_nome: 'Reels 2026' }, { item: { tipo: 'arquivo', id: fileId }, favorito: true, etiquetas: ['Natal'] }] })
    const [{ drive_id }] = (await admin.query('SELECT drive_id FROM drive.files WHERE id = $1', [fileId])).rows
    assert.equal(drive_id, other, 'o arquivo da subpasta acompanha a pasta')
    assert.equal((await admin.query('SELECT drive_id FROM drive.folders WHERE id = $1', [sub])).rows[0].drive_id, other)
    const fav = (await ok('drive_recentes_favoritos', { lista: 'favoritos' })).itens; assert.equal(fav[0].id, fileId)
    const use = await ok('drive_uso', {}); assert.equal(use.por_tipo[0].tipo, 'video'); assert.equal(use.maiores[0].id, fileId)
  })

  await check('Drive: lixeira, restaurar e esvaziar apagando os arquivos do armazenamento', async () => {
    await fails('drive_lixeira', { acao: 'enviar', itens: [{ tipo: 'arquivo', id: fileId }] }, 'INVALID_INPUT')
    await ok('drive_lixeira', { acao: 'enviar', itens: [{ tipo: 'arquivo', id: fileId }], confirmado: true })
    assert.equal((await ok('drive_buscar', { busca: 'natal', tipo: 'video' })).arquivos.length, 0)
    await ok('drive_lixeira', { acao: 'restaurar', itens: [{ tipo: 'arquivo', id: fileId }], confirmado: true })
    await ok('drive_lixeira', { acao: 'enviar', itens: [{ tipo: 'pasta', id: folderId }], confirmado: true })
    await fails('drive_listar_pasta', { pasta_id: folderId }, 'INVALID_STATE')
    const r = await ok('drive_esvaziar_lixeira', { confirmado: true })
    assert.equal(r.arquivos_apagados, 1); assert.equal(r.pastas_apagadas, 2)
    const del = storageCalls.find(c => c.method === 'DELETE')!
    assert.deepEqual(JSON.parse(del.body!).prefixes.length, 1); assert(JSON.parse(del.body!).prefixes[0].startsWith('org_A/'))
    assert.equal((await admin.query('SELECT count(*) FROM drive.files')).rows[0].count, '0')
  })

  await check('Drive: quem só visualiza consulta e não altera; outra empresa não vê', async () => {
    assert.equal((await ok('drive_listar_drives', {}, viewer)).drives.length, 2)
    await fails('drive_criar_drive', { nome: 'x' }, 'ACCESS_DENIED', viewer)
    await fails('drive_listar_drives', {}, 'ACCESS_DENIED', stranger)
  })

  let siteId = ''
  await check('Analytics: cadastrar e editar site, código, verificar instalação, metas e definições', async () => {
    const c = await ok('analytics_criar_site', { nome: 'Loja', dominios: ['https://www.minhaloja.com.br/', 'lixo'], pedir_consentimento: true })
    siteId = c.site.id; assert.deepEqual(c.site.domains, ['www.minhaloja.com.br'])
    assert.match(c.codigo, /^<script async src="https:\/\/app\.example\.com\/otto\.js" data-key="otto_[0-9a-f]{32}" data-consent="required"><\/script>$/)
    const e = await ok('analytics_editar_site', { site_id: siteId, dominios: ['minhaloja.com.br'], pedir_consentimento: false })
    assert.deepEqual(e.site.domains, ['minhaloja.com.br']); assert.equal(e.site.require_consent, false)
    const v0 = await ok('analytics_verificar_instalacao', { site_id: siteId }); assert.equal(v0.funcionando, false)
    const meta = (await ok('analytics_criar_meta', { site_id: siteId, nome: 'Contato', evento: '$pageview', pagina: '/obrigado' })).meta
    await fails('analytics_criar_meta', { site_id: siteId, nome: 'x', evento: '$pageview' }, 'INVALID_INPUT')
    assert.equal((await ok('analytics_listar_metas', { site_id: siteId })).metas.length, 1)
    const pv = await ok('analytics_apagar_meta', { site_id: siteId, meta_id: meta.id }); assert.equal(pv.precisa_confirmar, true, 'apagar pede confirmação')
    assert.equal((await ok('analytics_listar_metas', { site_id: siteId })).metas.length, 1, 'sem confirmação nada muda')
    await ok('analytics_apagar_meta', { site_id: siteId, meta_id: meta.id, confirmado: true })
    await ok('analytics_criar_meta', { site_id: siteId, nome: 'Assinatura', evento: 'assinou' })
    await ok('analytics_definir_evento', { site_id: siteId, evento: 'assinou', nome: 'Assinatura', descricao: 'Cliente pagou o plano' })
    await ok('analytics_definir_evento', { site_id: siteId, evento: 'assinou', nome: 'Assinatura paga' })
    assert.equal((await admin.query('SELECT label FROM analytics.event_definitions')).rows[0].label, 'Assinatura paga')
    const code = await ok('analytics_gerar_codigo_eventos', { acoes: [{ evento: 'clicou_comprar', quando: 'clique', seletor: '#comprar"x', propriedades: { plano: 'pro' } }, { evento: 'viu_obrigado', quando: 'abrir_pagina', pagina: '/obrigado' }] })
    assert(code.codigo.includes('e.target.closest("#comprar\\"x")') && code.codigo.includes('otto.track("clicou_comprar", {"plano":"pro"})'))
    const lnk = await ok('analytics_criar_link_campanha', { url: 'https://minhaloja.com.br/natal', fonte: 'Instagram', meio: 'social', campanha: 'Natal Ação 2026' })
    assert.equal(lnk.link, 'https://minhaloja.com.br/natal?utm_source=instagram&utm_medium=social&utm_campaign=natal-acao-2026')
    await fails('analytics_criar_site', { nome: 'x' }, 'ACCESS_DENIED', viewer)
  })

  await check('Analytics: relatórios e consultas pelas mesmas operações da API', async () => {
    const ev = (d: string, s: string, e: string, path: string, t: string, extra: { utm?: string; p?: object; u?: string } = {}) => admin.query(`INSERT INTO analytics.events
      (event_id, property_id, workspace_id, event, "timestamp", distinct_id, user_id, session_id, url, host, path, utm_source, utm_campaign, device, country, properties)
      VALUES (gen_random_uuid(), $1, (SELECT workspace_id FROM analytics.properties WHERE id = $1), $2, $3, $4, $5, $6, $7, 'minhaloja.com.br', $8, $9, $10, 'mobile', 'BR', $11)`,
      [siteId, e, t, d, extra.u ?? null, s, `https://minhaloja.com.br${path}`, path, extra.utm ?? null, extra.utm ? 'natal' : null, extra.p ? JSON.stringify(extra.p) : null])
    const dia = (n: number, h = 12) => new Date(Date.now() - n * 86400000 - (60 - h) * 60000).toISOString()
    await ev('v1', 's1', '$pageview', '/precos', dia(1, 12), { utm: 'instagram' }); await ev('v1', 's1', '$pageview', '/assinar', dia(1, 13))
    await ev('v1', 's1', 'assinou', '/assinar', dia(1, 14), { p: { plano: 'pro', valor: 99 } })
    await ev('v2', 's2', '$pageview', '/precos', dia(0, 12), { utm: 'google' }); await ev('v2', 's2', 'assinou', '/obrigado', dia(0, 13), { p: { plano: 'basico', valor: 49 } })
    await ev('v3', 's3', '$pageview', '/obrigado', dia(0, 14))
    assert.equal((await ok('analytics_listar_sites', {})).sites.length, 1)
    const tot = (await ok('analytics_relatorio', { site_id: siteId, nome: 'totais' })).linhas[0]; assert.equal(Number(tot.visitantes), 3)
    const t = await ok('analytics_tendencia', { site_id: siteId, series: [{ evento: 'assinou', filtros: [{ campo: 'pais', valor: "BR' OR 1=1" }] }] })
    assert.equal(t.series[0].total, 0, 'o valor do filtro vai como parâmetro')
    assert.equal((await ok('analytics_tendencia', { site_id: siteId, series: [{ evento: 'assinou' }], quebra: 'prop:plano' })).series.length, 2)
    await fails('analytics_tendencia', { site_id: siteId, series: [] }, 'INVALID_INPUT')
    const cmp = await ok('analytics_comparar_periodos', { site_id: siteId }); assert.ok(cmp.metricas.length > 3)
    const f = await ok('analytics_funil', { site_id: siteId, passos: [{ evento: '$pageview', filtros: [{ campo: 'pagina', valor: '/precos' }] }, { evento: 'assinou' }] })
    assert.deepEqual(f.passos.map((x: { pessoas: number }) => x.pessoas), [2, 2])
    const quem = await ok('analytics_quem_no_funil', { site_id: siteId, passos: [{ evento: '$pageview' }, { evento: 'assinou' }], passo: 1, situacao: 'desistiram' })
    assert.deepEqual(quem.pessoas.map((p: { pessoa: string }) => p.pessoa), ['v3'])
    assert.equal((await ok('analytics_quem_fez', { site_id: siteId, evento: 'assinou' })).pessoas.length, 2)
    const canais = await ok('analytics_relatorio', { site_id: siteId, nome: 'canais' })
    assert.deepEqual(canais.linhas.map((i: { canal: string }) => i.canal).sort(), ['Busca orgânica', 'Direto', 'Social orgânico'])
    assert.equal((await ok('analytics_caminhos', { site_id: siteId, pagina: '/precos' })).tipo, 'caminhos')
    assert.equal((await ok('analytics_retencao', { site_id: siteId })).coortes.reduce((n: number, c: { tamanho: number }) => n + c.tamanho, 0), 3)
    const cat = await ok('analytics_eventos_e_propriedades', { site_id: siteId, evento: 'assinou' })
    assert.ok(cat.eventos.some((e: { evento: string }) => e.evento === 'assinou'))
    assert.equal((await ok('analytics_ver_pessoa', { site_id: siteId, pessoa: 'v1' })).eventos.length, 3)
    const v = await ok('analytics_verificar_instalacao', { site_id: siteId }); assert.equal(v.funcionando, true)
    const sq = await ok('analytics_sql', { site_id: siteId, sql: "SELECT event, count(*)::int AS n FROM eventos WHERE event = 'assinou' GROUP BY 1" })
    assert.deepEqual(sq.linhas, [{ event: 'assinou', n: 2 }])
    await fails('analytics_sql', { site_id: siteId, sql: 'DELETE FROM analytics.events' }, 'INVALID_INPUT')
    await fails('analytics_sql', { site_id: siteId, sql: 'SELECT * FROM analytics.properties' }, 'INVALID_INPUT')
    assert.equal((await ok('analytics_sql', { site_id: siteId, sql: 'SELECT count(*)::int AS n FROM eventos' })).linhas[0].n > 0, true, 'depois de um erro, a mesma sessão continua funcionando')
    assert.deepEqual((await ok('analytics_listar_pesquisas', { site_id: siteId })).pesquisas, [])
    const at = await ok('analytics_relatorio', { site_id: siteId, nome: 'atribuicao', conversao: 'assinou' })
    assert.equal(at.linhas.reduce((n: number, l: { conversoes: number }) => n + Number(l.conversoes), 0), 2)
  })

  await check('Analytics: insights, painéis, coortes, flags com prévia, experimentos, pesquisas, alertas e anotações', async () => {
    const ins = (await ok('analytics_criar_insight', { site_id: siteId, nome: 'Assinaturas', tipo: 'tendencia', definicao: { series: [{ evento: 'assinou' }] } })).insight
    assert.equal((await ok('analytics_rodar_insight', { site_id: siteId, insight_id: ins.id })).resultado.series[0].total, 2)
    const pn = (await ok('analytics_criar_painel', { site_id: siteId, nome: 'Marketing', insights: [ins.id] })).painel
    assert.equal((await ok('analytics_rodar_painel', { site_id: siteId, painel_id: pn.id })).itens.length, 1)
    const co = (await ok('analytics_criar_coorte', { site_id: siteId, nome: 'Assinantes', regras: [{ tipo: 'fez', evento: 'assinou' }] })).coorte
    assert.equal((await ok('analytics_membros_da_coorte', { site_id: siteId, coorte_id: co.id })).total, 2)
    assert.equal((await ok('analytics_listar_pessoas', { site_id: siteId, coorte_id: co.id })).pessoas.length, 2)
    await ok('analytics_criar_flag', { site_id: siteId, chave: 'nova-home', variantes: [{ chave: 'controle', peso: 50 }, { chave: 'nova', peso: 50 }] })
    const pv = await ok('analytics_ligar_flag', { site_id: siteId, chave: 'nova-home', ligada: true, porcentagem: 100 }); assert.equal(pv.precisa_confirmar, true)
    assert.equal((await admin.query("SELECT enabled FROM analytics.flags WHERE key = 'nova-home'")).rows[0].enabled, false)
    assert.equal((await ok('analytics_ligar_flag', { site_id: siteId, chave: 'nova-home', ligada: true, porcentagem: 100, confirmado: true })).flag.enabled, true)
    assert.equal((await ok('analytics_ligar_flag', { site_id: siteId, chave: 'nova-home', ligada: true, porcentagem: 10 })).flag.rollout, 10, '10% não pede confirmação')
    const ex = (await ok('analytics_criar_experimento', { site_id: siteId, nome: 'Home', flag: 'nova-home', objetivo: 'assinou' })).experimento
    await ok('analytics_comecar_experimento', { site_id: siteId, experimento_id: ex.id, confirmado: true })
    assert.ok(Array.isArray((await ok('analytics_resultado_experimento', { site_id: siteId, experimento_id: ex.id })).variantes))
    const ps = (await ok('analytics_criar_pesquisa', { site_id: siteId, nome: 'NPS', perguntas: [{ tipo: 'nps', texto: 'Recomendaria?' }] })).pesquisa
    assert.equal((await ok('analytics_ligar_pesquisa', { site_id: siteId, pesquisa_id: ps.id, ligada: true })).precisa_confirmar, true)
    assert.equal((await ok('analytics_resultados_pesquisa', { site_id: siteId, pesquisa_id: ps.id })).respostas, 0)
    await ok('analytics_criar_alerta', { site_id: siteId, nome: 'Visitas', metrica: 'visitantes', condicao: 'cai', valor: 30 })
    assert.equal((await ok('analytics_listar_alertas', { site_id: siteId })).alertas.length, 1)
    await ok('analytics_criar_anotacao', { site_id: siteId, dia: '2026-11-20', texto: 'Campanha de Natal' })
    assert.equal((await ok('analytics_listar_anotacoes', { site_id: siteId })).anotacoes[0].texto, 'Campanha de Natal')
    await fails('analytics_criar_insight', { site_id: siteId, nome: 'x', tipo: 'tendencia', definicao: { series: [{ evento: 'x' }] } }, 'ACCESS_DENIED', viewer)
    await fails('analytics_rodar_insight', { site_id: siteId, insight_id: '00000000-0000-0000-0000-000000000000' }, 'NOT_FOUND')
  })

  await check('Analytics: outra empresa não vê o site', async () => {
    await fails('analytics_relatorio', { site_id: siteId, nome: 'totais' }, 'ACCESS_DENIED', stranger)
    assert.equal((await ok('analytics_listar_sites', {}, viewer)).sites.length, 1)
    await fails('analytics_editar_site', { site_id: siteId, nome: 'x' }, 'ACCESS_DENIED', viewer)
  })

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

  await check('Vídeo: ler o projeto com os comentários, refazer seguindo-os (versão nova, comentários resolvidos) e permissões', async () => {
    // Um projeto com um vídeo de 20 s e dois comentários de revisão, como a equipe deixa no editor.
    const projetoId = crypto.randomUUID()
    const dados = { id: projetoId, name: 'Reel loja', format: '9:16', background: '#000', updatedAt: '2026-11-28T10:00',
      tracks: [{ id: 't1', kind: 'video', clips: [{ id: 'c1', start: 0, duration: 600, trimStart: 0, props: { fileId, box: { x: 0, y: 0, w: 100, h: 100 } } }] }] }
    await admin.query("INSERT INTO marketing.video_projects (id, workspace_id, name, format, data) VALUES ($1, 'org_A', 'Reel loja', '9:16', $2)", [projetoId, dados])
    const { rows: [pausa] } = await admin.query("INSERT INTO marketing.video_comments (project_id, workspace_id, segundo, texto, autor_nome) VALUES ($1, 'org_A', 5, 'corta essa pausa', 'Ana') RETURNING id", [projetoId])
    const { rows: [zoom] } = await admin.query("INSERT INTO marketing.video_comments (project_id, workspace_id, segundo, texto, autor_nome) VALUES ($1, 'org_A', 12, 'zoom lento aqui', 'Ana') RETURNING id", [projetoId])
    const lista = (await ok('video_listar_projetos', {})).projetos
    assert.equal(lista.find((x: { id: string }) => x.id === projetoId)?.comentarios_abertos, 2)
    const lido = await ok('video_ler_projeto', { projeto_id: projetoId })
    assert.deepEqual(lido.comentarios_abertos.map((c: { tempo: string; texto: string }) => `${c.tempo} ${c.texto}`), ['0:05 corta essa pausa', '0:12 zoom lento aqui'])
    assert.equal(lido.projeto.duracao_s, 20)
    // Quem só vê não edita; outra empresa não acha o projeto.
    await fails('video_editar_projeto', { projeto_id: projetoId, acoes: [{ tipo: 'cortar_trecho', de: 4, ate: 6 }] }, 'ACCESS_DENIED', viewer)
    await fails('video_ler_projeto', { projeto_id: projetoId }, 'ACCESS_DENIED', stranger)
    await fails('video_editar_projeto', { projeto_id: projetoId, acoes: [{ tipo: 'zoom', clipe: 'nao-existe', escala: 1.3 }] }, 'INVALID_INPUT')
    // Refaz seguindo os dois: zoom no trecho de 10 a 14 s e corte da pausa de 4 a 6 s (do fim para o começo).
    const feito = await ok('video_editar_projeto', { projeto_id: projetoId, comentarios_resolvidos: [pausa.id, zoom.id],
      acoes: [{ tipo: 'zoom', clipe: 'c1', escala: 1.3, de: 10, ate: 14 }, { tipo: 'cortar_trecho', de: 4, ate: 6 }] })
    assert.equal(feito.versao, 'Seguindo 2 comentários'); assert.equal(feito.comentarios_resolvidos, 2); assert.deepEqual(feito.comentarios_abertos_restantes, [])
    assert.equal(feito.projeto.duracao_s, 18)
    const { rows: versoes } = await admin.query('SELECT label, tipo, nomeada, autor FROM marketing.video_project_versions WHERE project_id = $1 ORDER BY created_at', [projetoId])
    assert.deepEqual(versoes.map((v: { tipo: string; nomeada: boolean }) => [v.tipo, v.nomeada]), [['antes', false], ['manual', true]], 'guarda o antes e cria a versão nova')
    assert.equal(versoes[1].label, 'Seguindo 2 comentários'); assert.equal(versoes[1].autor, 'ChatGPT')
    const { rows: comentarios } = await admin.query('SELECT resolvido_em IS NOT NULL AS ok, resolvido_na_versao_id IS NOT NULL AS versao FROM marketing.video_comments WHERE project_id = $1', [projetoId])
    assert(comentarios.every((c: { ok: boolean; versao: boolean }) => c.ok && c.versao), 'comentários resolvidos na versão nova')
    const { rows: [projeto] } = await admin.query('SELECT data FROM marketing.video_projects WHERE id = $1', [projetoId])
    const clipes = projeto.data.tracks[0].clips
    assert.equal(clipes.length, 2, 'o corte divide o vídeo em dois')
    assert(clipes.some((c: { props: { keyframes?: { scale: number }[] } }) => c.props.keyframes?.some(k => k.scale === 1.3)), 'zoom aplicado')
    assert.notEqual(projeto.data.rev, undefined, 'revisão nova: o editor aberto recarrega')
    const relido = await ok('video_ler_projeto', { projeto_id: projetoId })
    assert.equal(relido.comentarios_resolvidos_recentes[0].resolvido_na_versao, 'Seguindo 2 comentários')
  })

  await admin.end()
  console.log(JSON.stringify({ status: 'passed', checks: checks.length }))
}
main().catch(error => { console.error(error); process.exit(1) })
