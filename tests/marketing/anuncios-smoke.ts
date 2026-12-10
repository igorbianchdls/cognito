// Gerenciador de anúncios (Meta) contra um Postgres real: conexão simulada, limite de gasto, criativos, criação em duas
// etapas (nasce pausada), ativar e orçamento dentro do limite, custos só para dono/administrador, sincronização e o
// cliente real da Graph API com um fetch falso.   INBOX_TEST_DB_URL=postgres://… npx tsx tests/marketing/anuncios-smoke.ts
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

process.env.INBOX_CREDENTIAL_KEY = randomBytes(32).toString('base64')
delete process.env.META_ADS_MODO
const checks: string[] = []
const check = async (name: string, fn: () => Promise<void> | void) => { await fn(); checks.push(name); console.log('PASS', name) }

async function pure() {
  const { metaReal, hashEmail, hashTelefone, modoAtual } = await import('../../src/products/marketing/server/anuncios/meta')
  const { lerCampanha } = await import('../../src/products/marketing/server/anuncios/core')

  await check('modo simulado por padrão; real só com a chave do servidor e o app configurado', () => {
    assert.equal(modoAtual(), 'simulado')
    process.env.META_ADS_MODO = 'real'
    assert.equal(modoAtual(), 'simulado', 'sem app id/segredo continua simulado')
    process.env.INBOX_META_APP_ID = '123'; process.env.INBOX_META_APP_SECRET = 'segredo'
    assert.equal(modoAtual(), 'real')
    delete process.env.META_ADS_MODO
  })

  await check('hash de e-mail e telefone no formato da Meta; leitura do assistente barra o que a Meta recusaria', () => {
    assert.equal(hashEmail(' Ana@X.com '), hashEmail('ana@x.com')); assert.equal(hashEmail('sem-arroba'), '')
    assert.equal(hashTelefone('(11) 98888-7777'), hashTelefone('+55 11 988887777'))
    const r = lerCampanha({ nome: '', objetivo: 'leads', orcamento_diario: 3, inicio: '2026-01-01', posicionamentos: { automatico: false } }, '2026-12-07')
    for (const p of ['nome', 'mínimo de R$ 6', 'passado', 'posicionamento', 'criativo', 'formulário']) assert(r.problemas.join(' ').includes(p), p)
    const ok = lerCampanha({ nome: 'Black Friday', objetivo: 'trafego', orcamento_diario: 20.555, inicio: '2026-12-08', fim: '2026-12-10', criativo_id: '11111111-2222-4333-8444-555555555555',
      publico: { idade_min: 10, idade_max: 99, cidades: [{ key: '2643743', nome: 'São Paulo' }, { key: 'x y' }], interesses: [{ id: 'abc' }] } }, '2026-12-07')
    assert.deepEqual(ok.problemas, []); assert.equal(ok.campanha.orcamento_diario, 20.56)
    assert.deepEqual([ok.campanha.publico.idade_min, ok.campanha.publico.idade_max, ok.campanha.publico.cidades.length, ok.campanha.publico.interesses.length], [18, 65, 1, 0])
  })

  await check('cliente real: cria campanha, conjunto, criativo e anúncio PAUSADOS, com appsecret_proof e orçamento em centavos', async () => {
    const calls: { method: string; path: string; body: URLSearchParams }[] = []
    const send = (async (url: URL | string, init?: RequestInit) => {
      const u = new URL(String(url)), body = init?.body instanceof URLSearchParams ? init.body : u.searchParams
      calls.push({ method: init?.method ?? 'GET', path: u.pathname, body })
      const id = u.pathname.endsWith('/campaigns') ? 'c1' : u.pathname.endsWith('/adsets') ? 's1' : u.pathname.endsWith('/adcreatives') ? 'k1' : u.pathname.endsWith('/ads') ? 'a1' : 'x'
      return new Response(JSON.stringify({ id }), { status: 200 })
    }) as typeof fetch
    const m = metaReal('TOKEN', send)
    const r = await m.criarCampanha('1234', { nome: 'Teste', objetivo: 'leads', orcamento_diario: 25.5, inicio: '2026-12-08', fim: null, pagina_id: 'p1', instagram_id: 'ig1', pixel_id: null, formulario_id: 'f1',
      publico: { idade_min: 25, idade_max: 45, generos: 'mulheres', cidades: [], estados: [], interesses: [], publicos: [], excluir: [] }, posicionamentos: { automatico: true, facebook: [], instagram: [] },
      criativo: { tipo: 'imagem', midia_url: 'https://x/img.png', texto: 'Oi', titulo: 'T', link: null, cta: 'SIGN_UP' } })
    assert.deepEqual(r, { campanha: 'c1', conjunto: 's1', criativo: 'k1', anuncio: 'a1', status: 'pausada' })
    assert.deepEqual(calls.map(c => c.path.replace(/^\/v[\d.]+/, '')), ['/act_1234/campaigns', '/act_1234/adsets', '/act_1234/adcreatives', '/act_1234/ads'])
    for (const c of calls) { assert.equal(c.body.get('access_token'), 'TOKEN'); assert.match(c.body.get('appsecret_proof') ?? '', /^[0-9a-f]{64}$/) }
    assert.equal(calls[0].body.get('status'), 'PAUSED'); assert.equal(calls[1].body.get('status'), 'PAUSED'); assert.equal(calls[3].body.get('status'), 'PAUSED')
    assert.equal(calls[1].body.get('daily_budget'), '2550')
    assert.deepEqual(JSON.parse(calls[1].body.get('targeting')!).genders, [2])
    assert.equal(JSON.parse(calls[2].body.get('object_story_spec')!).link_data.call_to_action.value.lead_gen_form_id, 'f1')
    const erro = metaReal('T', (async () => new Response(JSON.stringify({ error: { code: 190, message: 'expired' } }), { status: 400 })) as typeof fetch)
    await assert.rejects(erro.mudarStatus('c1', false), /expirou/)
  })
}

async function database(url: string) {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const core = await import('../../src/products/marketing/server/anuncios/core')
  const midia = await import('../../src/products/marketing/server/anuncios/midia')
  const { metaSimulado } = await import('../../src/products/marketing/server/anuncios/meta')
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  const db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []): Promise<any[]> => (await pool.query(q, p)).rows // eslint-disable-line @typescript-eslint/no-explicit-any
  const tag = randomBytes(4).toString('hex')
  const org = 'org_ads_' + tag, other = 'org_ads2_' + tag
  const dono = { userId: 'u_ads_dono_' + tag, orgId: org }, membro = { userId: 'u_ads_mem_' + tag, orgId: org }, leitor = { userId: 'u_ads_ver_' + tag, orgId: org }, estranho = { userId: 'u_ads_str_' + tag, orgId: other }
  const ids: number[] = []
  const seed = async (user: string, o: string, role: string) => {
    const e = 8e9 + Math.floor(Math.random() * 1e9), u = 8e9 + Math.floor(Math.random() * 1e9)
    const [known] = await sql('SELECT id FROM shared.empresas WHERE clerk_organization_id = $1', [o])
    const empresa = known?.id ?? e
    if (!known) { await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [empresa, o]); ids.push(empresa) }
    await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, user]); ids.push(u)
    await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, $3, 'active')`, [u, empresa, role])
  }
  await seed(dono.userId, org, 'owner'); await seed(membro.userId, org, 'member'); await seed(leitor.userId, org, 'viewer'); await seed(estranho.userId, other, 'owner')
  // Cliente simulado que guarda o que foi pedido.
  const pedidos: string[] = []
  core.registrarMetaFalso(() => { const s = metaSimulado(); return { ...s, mudarStatus: async (id, ativo) => { pedidos.push(`${ativo ? 'ativar' : 'pausar'}:${id}`) }, mudarOrcamento: async (id, v) => { pedidos.push(`orcamento:${id}:${v}`) } } })
  const d = { db, now: () => new Date('2026-12-07T15:00:00Z') }

  try {
    await check('conexão simulada: só dono/administrador conecta; escolhe conta, página e pixel; estado mostra "aguardando a Meta"', async () => {
      await assert.rejects(core.conectar(membro, 'https://app', d), /dono ou administrador/)
      const c = await core.conectar(dono, 'https://app', d) as { modo: string; opcoes: { contas: { id: string }[]; paginas: { id: string }[] } }
      assert.equal(c.modo, 'simulado')
      await assert.rejects(core.escolher(dono, { conta_id: 'act_outra', pagina_id: c.opcoes.paginas[0].id }, d), /conta de anúncios/)
      await core.escolher(dono, { conta_id: 'act_sim_1001', pagina_id: 'pg_sim_2001', pixel_id: 'px_sim_4001' }, d)
      const e = await core.estado(dono, d)
      assert.equal(e.aguardando_meta, true); assert.equal(e.conexao?.status, 'conectado'); assert.equal(e.conexao?.instagram?.nome, 'empresa.simulada'); assert.equal(e.limite_diario, null)
      const em = await core.estado(membro, d)
      assert.equal(em.limite_diario, undefined, 'membro não vê o limite'); assert.equal(em.conexao?.opcoes, undefined)
      await assert.rejects(core.estado(estranho, { db, now: d.now }).then(x => { if (x.conexao) throw new Error('vazou') }).then(() => { throw new Error('ok') }), /ok/)
    })

    let criativo = ''
    await check('criativos: link https, Drive da empresa e vídeo pronto; leitor não cria', async () => {
      await assert.rejects(midia.salvarCriativo(leitor, { nome: 'X', origem: 'link', midia_url: 'https://x/a.png' }, d), /visualizar/)
      await assert.rejects(midia.salvarCriativo(membro, { nome: 'X', origem: 'link', midia_url: 'http://x/a.png' }, d), /https/)
      await assert.rejects(midia.salvarCriativo(membro, { nome: 'X', origem: 'drive', ref: '00000000-0000-0000-0000-000000000000' }, d), /Drive/)
      criativo = (await midia.salvarCriativo(membro, { nome: 'Oferta verão', origem: 'link', midia_url: 'https://cdn.loja.teste/verao.jpg', texto: 'Tudo com 30% off', titulo: 'Verão', link: 'https://loja.teste/verao', cta: 'SHOP_NOW' }, d)).id
      const l = await midia.listarCriativos(membro, d)
      assert.equal(l.criativos[0].tipo, 'imagem'); assert.equal('gasto' in l.criativos[0], false, 'membro não vê custo')
      assert.equal((await midia.listarCriativos(estranho, d)).criativos.length, 0)
    })

    const dados = (extra: Record<string, unknown> = {}) => ({ nome: 'Verão 2026', objetivo: 'trafego', orcamento_diario: 50, inicio: '2026-12-08', fim: '2026-12-17', criativo_id: criativo,
      publico: { idade_min: 25, idade_max: 45, cidades: [{ key: '2643743', nome: 'São Paulo, SP' }] }, posicionamentos: { automatico: true }, ...extra })
    let campanha = ''
    await check('criação em duas etapas: sem limite não cria; prévia com gasto máximo; chave conferida; nasce pausada', async () => {
      await assert.rejects(core.criarCampanha(dono, dados(), d), /limite de gasto/)
      await assert.rejects(core.salvarLimite(membro, { limite_diario: 100 }, d), /dono ou administrador/)
      await core.salvarLimite(dono, { limite_diario: 80 }, d)
      await assert.rejects(core.criarCampanha(membro, dados(), d), /dono ou administrador/)
      const p = await core.criarCampanha(dono, dados({ orcamento_diario: 90 }), d) as { previa: { problemas: string[] }; chave: string | null }
      assert.match(p.previa.problemas.join(' '), /passa do limite/); assert.equal(p.chave, null)
      const ok = await core.criarCampanha(dono, dados(), d) as { previa: { gasto_maximo: number; periodo: string; nasce: string; simulada: boolean }; chave: string }
      assert.equal(ok.previa.gasto_maximo, 500); assert.equal(ok.previa.periodo, '10 dia(s)'); assert.equal(ok.previa.nasce, 'pausada'); assert.equal(ok.previa.simulada, true)
      assert.equal((await sql('SELECT count(*)::int n FROM marketing.ads_campanhas WHERE workspace_id = $1', [org]))[0].n, 0, 'prévia não cria')
      await assert.rejects(core.criarCampanha(dono, { ...dados({ orcamento_diario: 60 }), confirmar: true, chave: ok.chave }, d), /mudou/)
      const r = await core.criarCampanha(dono, { ...dados(), confirmar: true, chave: ok.chave }, d) as { id: string; status: string }
      assert.equal(r.status, 'pausada'); campanha = r.id
      const [row] = await sql('SELECT status, meta_id, simulada FROM marketing.ads_campanhas WHERE id = $1', [campanha])
      assert.equal(row.status, 'pausada'); assert.match(row.meta_id, /^cmp_sim_/); assert.equal(row.simulada, true)
    })

    await check('ativar e mudar orçamento: prévia, confirmação e soma das ativas dentro do limite; pausar pode quem edita', async () => {
      await assert.rejects(core.alterarCampanha(membro, campanha, { acao: 'ativar' }, d), /dono ou administrador/)
      const p = await core.alterarCampanha(dono, campanha, { acao: 'ativar' }, d) as { previa: { gasto_maximo: number }; chave: string }
      assert.equal(pedidos.length, 0, 'prévia não chama a Meta')
      await assert.rejects(core.alterarCampanha(dono, campanha, { acao: 'ativar', confirmar: true, chave: 'errada' }, d), /prévia/)
      await core.alterarCampanha(dono, campanha, { acao: 'ativar', confirmar: true, chave: p.chave }, d)
      assert.equal(pedidos.at(-1)?.startsWith('ativar:cmp_sim_'), true)
      // Segunda campanha: 50 + 40 passaria de 80.
      const p2 = await core.criarCampanha(dono, dados({ nome: 'Outra', orcamento_diario: 40, fim: null }), d) as { chave: string; previa: { gasto_maximo: number } }
      assert.equal(p2.previa.gasto_maximo, 1200, 'sem fim: 30 dias')
      const c2 = (await core.criarCampanha(dono, { ...dados({ nome: 'Outra', orcamento_diario: 40, fim: null }), confirmar: true, chave: p2.chave }, d) as { id: string }).id
      await assert.rejects(core.alterarCampanha(dono, c2, { acao: 'ativar' }, d), /Passaria do limite/)
      await assert.rejects(core.alterarCampanha(dono, campanha, { acao: 'orcamento', orcamento_diario: 81 }, d), /Passaria do limite/)
      const o = await core.alterarCampanha(dono, campanha, { acao: 'orcamento', orcamento_diario: 30 }, d) as { chave: string }
      await core.alterarCampanha(dono, campanha, { acao: 'orcamento', orcamento_diario: 30, confirmar: true, chave: o.chave }, d)
      const p3 = await core.alterarCampanha(dono, c2, { acao: 'ativar' }, d) as { chave: string; previa: { total_ativas_por_dia: number } }
      assert.equal(p3.previa.total_ativas_por_dia, 70)
      await core.alterarCampanha(dono, c2, { acao: 'ativar', confirmar: true, chave: p3.chave }, d)
      await assert.rejects(core.salvarLimite(dono, { limite_diario: 50 }, d), /já somam/)
      await assert.rejects(core.alterarCampanha(leitor, c2, { acao: 'pausar' }, d), /visualizar/)
      assert.equal((await core.alterarCampanha(membro, c2, { acao: 'pausar' }, d) as { status: string }).status, 'pausada')
      await assert.rejects(core.alterarCampanha(estranho, campanha, { acao: 'pausar' }, d), /não encontrada|Conecte/)
    })

    await check('sincronização simulada: números por dia; custos (gasto, CPL, ROAS) só para dono/administrador', async () => {
      await core.sincronizar(sql as never, org, { now: () => new Date('2026-12-12T15:00:00Z') })
      const dl = await core.listarCampanhas(dono, { dias: 30 }, d)
      const c = dl.campanhas.find(x => x.id === campanha) as unknown as Record<string, number>
      assert(c.impressoes > 0 && c.gasto > 0 && c.cliques > 0, JSON.stringify(c))
      assert.equal(dl.totais.orcamento_ativo, 30); assert.equal(dl.totais.limite_diario, 80)
      const ml = await core.listarCampanhas(membro, { dias: 30 }, d)
      const cm = ml.campanhas.find(x => x.id === campanha) as Record<string, unknown>
      assert.equal('gasto' in cm, false); assert.equal('orcamento_diario' in cm, false); assert.equal('gasto' in ml.totais, false)
      assert.equal((cm.impressoes as number), c.impressoes)
      const h = await core.historico(membro, d)
      assert(h.acoes.some(a => a.acao === 'ativou') && h.acoes.every(a => Object.keys(a.detalhe).length === 0))
    })

    const publicos = await import('../../src/products/marketing/server/anuncios/publicos')
    const leads = await import('../../src/products/marketing/server/anuncios/leads')
    const otim = await import('../../src/products/marketing/server/anuncios/otimizacao')
    await check('públicos de anúncio: do público do CRM, só e-mail/telefone em hash, sem quem saiu; semelhante pede 100+; leitor não cria', async () => {
      const [seg] = await sql(`INSERT INTO crm.segments (workspace_id, name, rules) VALUES ($1, 'Loja', $2) RETURNING id`, [org, { modo: 'todas', condicoes: [{ campo: 'origem', op: 'igual', valor: 'loja' }] }])
      const ks = await sql(`INSERT INTO crm.contacts (workspace_id, name, email, phone, source) VALUES ($1, 'A', 'a@x.com', null, 'loja'), ($1, 'B', null, '+5511977776666', 'loja'), ($1, 'C', 'c@x.com', null, 'loja'), ($1, 'D', 'd@x.com', null, 'outra') RETURNING id`, [org])
      await sql(`INSERT INTO crm.optouts (workspace_id, contact_id, kind) VALUES ($1, $2, 'email')`, [org, ks[2].id])
      let enviado: [string, string][] = []
      core.registrarMetaFalso(() => { const s = metaSimulado(); return { ...s, enviarUsuarios: async (_p, l) => { enviado = l; return l.length }, mudarStatus: async (id, ativo) => { pedidos.push(`${ativo ? 'ativar' : 'pausar'}:${id}`) } } })
      await assert.rejects(publicos.criarPublico(leitor, { tipo: 'personalizado', nome: 'X', segmento_id: seg.id }, d), /visualizar/)
      const r = await publicos.criarPublico(membro, { tipo: 'personalizado', nome: 'Clientes da loja', segmento_id: seg.id }, d) as { id: string; enviados: number }
      assert.equal(r.enviados, 2, 'A e B; C saiu, D é de outra origem')
      assert(enviado.every(([e, t]) => /^([0-9a-f]{64})?$/.test(e) && /^([0-9a-f]{64})?$/.test(t)) && !JSON.stringify(enviado).includes('@'), 'só hash')
      await assert.rejects(publicos.criarPublico(membro, { tipo: 'semelhante', nome: 'Parecidos', base_id: r.id, percentual: 1 }, d), /100 pessoas/)
      await sql('UPDATE marketing.ads_publicos SET enviados = 150 WHERE id = $1', [r.id])
      await publicos.criarPublico(membro, { tipo: 'semelhante', nome: 'Parecidos', base_id: r.id, percentual: 2 }, d)
      const l = await publicos.listarPublicos(membro, d)
      assert.equal(l.publicos.length, 2); assert.equal((await publicos.listarPublicos(estranho, d)).publicos.length, 0)
      await assert.rejects(publicos.alterarPublico(membro, r.id, { acao: 'excluir' }, d), /dono ou administrador/)
    })

    await check('formulário de lead: liga o da página; lead vira contato com etiqueta, uma vez só; vai para a fila de conversões', async () => {
      await assert.rejects(leads.salvarFormulario(membro, { meta_id: 'form_outro' }, d), /página conectada/)
      const f = await leads.salvarFormulario(membro, { meta_id: 'form_sim_5001', etiqueta: 'Lead verão' }, d) as { id: string }
      const lead = { id: 'lead_1_' + tag, formulario: 'form_sim_5001', campanha: null, criado: new Date().toISOString(), campos: { full_name: 'Bia Souza', email: 'Bia@Ex.com', phone_number: '(11) 95555-4444', cidade: 'SP' } }
      const r1 = await leads.registrarLead(sql as never, org, lead) as { contato_id: string }
      assert.ok(r1.contato_id)
      assert.deepEqual(await leads.registrarLead(sql as never, org, lead), { repetido: true })
      const [k] = await sql('SELECT name, email, phone, source, fields FROM crm.contacts WHERE id = $1', [r1.contato_id])
      assert.deepEqual([k.name, k.email, k.phone, k.fields.cidade], ['Bia Souza', 'bia@ex.com', '+5511955554444', 'SP'])
      const [t] = await sql(`SELECT count(*)::int n FROM crm.contact_tags ct JOIN crm.tags g ON g.id = ct.tag_id WHERE ct.contact_id = $1 AND g.name = 'Lead verão'`, [r1.contato_id])
      assert.equal(t.n, 1)
      await leads.salvarFormulario(membro, { id: f.id, ativo: false }, d)
      assert.deepEqual(await leads.registrarLead(sql as never, org, { ...lead, id: 'lead_2_' + tag }), { ignorado: true })
      await leads.salvarFormulario(membro, { id: f.id, ativo: true }, d)
      const teste = await leads.leadDeTeste(membro, { id: f.id }, d) as { contato_id: string }
      assert.ok(teste.contato_id)
      const lf = await leads.listarFormularios(membro, d)
      assert.equal(lf.formularios[0].leads, 2); assert(!lf.leads.some(x => x.resumo.includes('bia@')), 'e-mail mascarado na lista')
      assert.equal(lf.disponiveis.some(x => x.id === 'form_sim_5001'), false)
      const s = await otim.enviarConversoes(sql as never, org)
      assert.equal(s.enviadas, 2)
      assert.equal((await sql(`SELECT count(*)::int n FROM marketing.ads_conversoes WHERE workspace_id = $1 AND status = 'enviado'`, [org]))[0].n, 2)
      assert.equal((await otim.enviarConversoes(sql as never, org)).enviadas, 0, 'cada conversão vai uma vez')
    })

    await check('webhook de leads: só conexões reais da página; ignora o resto', async () => {
      const r = await leads.receberWebhook(sql as never, { entry: [{ id: 'pg_sim_2001', changes: [{ field: 'leadgen', value: { page_id: 'pg_sim_2001', leadgen_id: 'x' } }, { field: 'feed', value: {} }] }] })
      assert.equal(r.leads, 0, 'a conexão do teste é simulada')
    })

    await check('regras: só dono/administrador cria; pausa a campanha que passou do limite e registra; membro não vê custos em Resultados', async () => {
      await assert.rejects(otim.salvarRegra(membro, { nome: 'R', metrica: 'cpl', operador: 'maior', valor: 1, janela_dias: 3, acao: 'pausar' }, d), /dono ou administrador/)
      await assert.rejects(otim.salvarRegra(dono, { nome: 'R', metrica: 'xyz', operador: 'maior', valor: 1, acao: 'pausar' }, d), /Métrica/)
      await otim.salvarRegra(dono, { nome: 'Clique caro', metrica: 'cpc', operador: 'maior', valor: 0.0001, janela_dias: 30, acao: 'avisar' }, d)
      await otim.salvarRegra(dono, { nome: 'Gasto alto', campanha_id: campanha, metrica: 'gasto', operador: 'maior', valor: 1, janela_dias: 30, acao: 'pausar' }, d)
      const antes = pedidos.length
      const r = await otim.avaliarRegras(sql as never, org)
      assert.equal(r.regras, 2); assert(r.disparos >= 2, JSON.stringify(r))
      assert(pedidos.slice(antes).some(p => p.startsWith('pausar:')))
      assert.equal((await sql('SELECT status FROM marketing.ads_campanhas WHERE id = $1', [campanha]))[0].status, 'pausada')
      assert.equal((await otim.avaliarRegras(sql as never, org)).regras, 0, 'espera 6 horas para avaliar de novo')
      const lr = await otim.listarRegras(membro, d)
      assert(lr.disparos.some(x => x.acao === 'regra_pausou') && lr.disparos.some(x => x.acao === 'regra_avisou'))
      const rd = await otim.resultados(dono, { dias: 30 }, d), rm = await otim.resultados(membro, { dias: 30 }, d)
      assert((rd.totais.gasto ?? 0) > 0 && rd.funil.leads === 2 && rd.funil.no_crm === 2 && rd.conversoes.enviadas === 2, JSON.stringify(rd.funil))
      assert.equal('gasto' in rm.totais, false); assert.equal('receita' in rm.funil, false); assert.equal(rm.serie.some(x => 'gasto' in x), false)
    })

    await check('conector: anuncios_criar_campanha devolve prévia e chave sem criar; membro não cria; erros viram erros do CRM', async () => {
      const { OPERACOES_ANUNCIOS } = await import('../../src/products/marketing/server/anuncios/operacoes')
      const op = (n: string) => OPERACOES_ANUNCIOS.find(o => o.ferramenta === n)!
      const x = (p: typeof dono, e: Record<string, unknown>) => ({ p, e: op('anuncios_criar_campanha').entrada().parse(e), origem: 'https://app', d: { db } })
      const antes = (await sql('SELECT count(*)::int n FROM marketing.ads_campanhas WHERE workspace_id = $1', [org]))[0].n
      const e = { nome: 'Pelo Claude', objetivo: 'trafego', orcamento_diario: 10, inicio: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), criativo_id: criativo }
      const r = await op('anuncios_criar_campanha').executar(x(dono, e)) as { previa: { nasce: string }; chave: string }
      assert.equal(r.previa.nasce, 'pausada'); assert.ok(r.chave)
      assert.equal((await sql('SELECT count(*)::int n FROM marketing.ads_campanhas WHERE workspace_id = $1', [org]))[0].n, antes)
      await assert.rejects(op('anuncios_criar_campanha').executar(x(membro, e)), (err: Error & { code?: string; status?: number }) => err.constructor.name === 'InboxError' && err.status === 403)
      const res = await op('anuncios_resumo').executar({ p: membro, e: { dias: 30 }, origem: 'https://app', d: { db } }) as { campanhas: Record<string, unknown>[]; limite_diario: unknown }
      assert.equal(res.limite_diario, undefined); assert(res.campanhas.every(c => !('gasto' in c)))
    })

    await check('relógio dos anúncios roda sem quebrar (sincroniza, conversões, regras, públicos)', async () => {
      const out = await otim.tickAnuncios(sql as never)
      assert.equal(typeof out.sincronizadas, 'number'); assert.equal((out.regras as { erro?: boolean }).erro, undefined); assert.equal((out.publicos as { erro?: boolean }).erro, undefined)
    })
  } finally {
    core.registrarMetaFalso(null)
    for (const w of [org, other]) {
      for (const t of ['ads_acoes', 'ads_regras', 'ads_metricas', 'ads_campanhas', 'ads_criativos', 'ads_publicos', 'ads_leads', 'ads_formularios', 'ads_conversoes', 'ads_cursor', 'ads_conexoes']) await sql(`DELETE FROM marketing.${t} WHERE workspace_id = $1`, [w]).catch(() => {})
      for (const t of ['automation_events', 'optouts', 'contact_tags', 'contacts', 'tags', 'segments']) await sql(`DELETE FROM crm.${t} WHERE workspace_id = $1`, [w]).catch(() => {})
      await sql('DELETE FROM marketing_private.ads_tokens WHERE workspace_id = $1', [w]).catch(() => {})
    }
    await sql('DELETE FROM shared.usuarios_empresas WHERE usuario_id = ANY($1) OR empresa_id = ANY($1)', [ids]).catch(() => {})
    await sql('DELETE FROM shared.usuarios WHERE id = ANY($1)', [ids]).catch(() => {})
    await sql('DELETE FROM shared.empresas WHERE id = ANY($1)', [ids]).catch(() => {})
    await pool.end()
  }
}

async function main() {
  await pure()
  const url = process.env.INBOX_TEST_DB_URL
  if (url) await database(url)
  console.log(JSON.stringify({ status: 'passed', checks: checks.length, database: url ? 'tested' : 'skipped (INBOX_TEST_DB_URL)' }))
}
main().catch(error => { console.error(error); process.exit(1) })
