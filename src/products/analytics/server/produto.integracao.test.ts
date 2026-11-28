// O lado "produto" contra o Postgres de verdade: pesquisas, contas (B2B), editor SQL (só leitura e só a empresa),
// token da barra, erros, ciclo de vida, frequência, correlação no funil, sobreposição de segmentos e previsão de compra.
// Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url

describe('Analytics: pesquisas, contas, SQL, barra, erros e explorações', { skip: !url }, () => {
  let pg: typeof import('./pg'), coleta: typeof import('./coleta'), dados: typeof import('./dados'), capture: typeof import('./capture'), produto: typeof import('./produto'), motor: typeof import('./motor')
  const ana = { userId: 'ana', orgId: 'org_a' }, edu = { userId: 'edu', orgId: 'org_b' }
  let site = '', alheio = ''
  const agora = new Date()
  const ha = (dias: number, min = 0) => new Date(agora.getTime() - dias * 86400000 - min * 60000).toISOString()
  const periodo = { de: ha(30), ate: new Date(agora.getTime() + 60000).toISOString() }

  before(async () => {
    pg = await import('./pg'); coleta = await import('./coleta'); dados = await import('./dados'); capture = await import('./capture'); produto = await import('./produto'); motor = await import('./motor')
    site = ((await pg.comoPessoa(ana, db => dados.criar(db, ana, 'sites', { name: 'SaaS', domains: ['saas.com'] }))) as { id: string }).id
    alheio = ((await pg.comoPessoa(edu, db => dados.criar(db, edu, 'sites', { name: 'Outra', domains: ['outra.com'] }))) as { id: string }).id
    const ev = (d: string, s: string, e: string, path: string, t: string, extra: { g?: string; p?: Record<string, unknown> } = {}) =>
      ({ e, d, s, t, url: `https://saas.com${path}`, ...(extra.g ? { g: extra.g } : {}), ...(extra.p ? { p: extra.p } : {}) })
    const lote = (events: ReturnType<typeof ev>[], dias: number, prop = site, ws = 'org_a') =>
      coleta.gravarEventos(capture.toRows({ id: prop, workspace_id: ws, domains: [] }, { k: 'otto_' + '0'.repeat(32), events }, { ua: 'Mozilla/5.0 Chrome/120', now: new Date(agora.getTime() - dias * 86400000) }))
    // Acme: duas pessoas; a1 usa toda semana (3 semanas), a2 só uma vez. Beta: b1, usa há 2 semanas e some.
    await lote([ev('a1', 'x1', '$empresa', '/app', ha(15, 30), { g: 'acme', p: { nome: 'Acme Ltda', plano: 'pro' } }), ev('a1', 'x1', '$pageview', '/app', ha(15, 29), { g: 'acme' }),
      ev('a1', 'x1', 'relatorio', '/app/relatorios', ha(15, 28), { g: 'acme' })], 15)
    await lote([ev('a1', 'x2', '$pageview', '/app', ha(8, 10), { g: 'acme' }), ev('a1', 'x2', 'relatorio', '/app/relatorios', ha(8, 9), { g: 'acme' })], 8)
    await lote([ev('a1', 'x3', '$pageview', '/app', ha(1, 10), { g: 'acme' }), ev('a1', 'x3', '$pageview', '/app', ha(0, 10), { g: 'acme' }),
      ev('a2', 'x4', '$pageview', '/app', ha(1, 5), { g: 'acme' })], 1)
    await lote([ev('b1', 'y1', '$empresa', '/app', ha(15, 20), { g: 'beta', p: { nome: 'Beta SA' } }), ev('b1', 'y1', '$pageview', '/app', ha(15, 19), { g: 'beta' })], 15)
    // Funil /app → plano → assinou: quem viu /ajuda desistiu, quem viu /casos converteu.
    for (const [d, conv, extra] of [['f1', true, '/casos'], ['f2', true, '/casos'], ['f3', false, '/ajuda'], ['f4', false, '/ajuda'], ['f5', false, null]] as const) {
      await lote([ev(d, `s${d}`, '$pageview', '/app', ha(3, 30)), ...(extra ? [ev(d, `s${d}`, '$pageview', extra, ha(3, 29))] : []), ev(d, `s${d}`, '$pageview', '/plano', ha(3, 28)),
        ...(conv ? [ev(d, `s${d}`, 'assinou', '/plano', ha(3, 27), { p: { valor: 50 } })] : [])], 3)
    }
    // Erros: o mesmo erro duas vezes (pessoas diferentes) e outro uma vez.
    await lote([ev('a1', 'x3', '$erro', '/app', ha(0, 9), { p: { tipo: 'erro', mensagem: 'x is undefined', arquivo: 'https://saas.com/app.js', pilha: 'at f (app.js:1)' } }),
      ev('a2', 'x4', '$erro', '/app', ha(0, 8), { p: { tipo: 'erro', mensagem: 'x is undefined', arquivo: 'https://saas.com/app.js' } }),
      ev('a2', 'x4', '$erro', '/app', ha(0, 7), { p: { tipo: 'promessa', mensagem: 'Falha no fetch' } })], 0)
    // Outra empresa (não pode aparecer no SQL).
    await lote([ev('z1', 'z1', '$pageview', '/', ha(0, 1))], 0, alheio, 'org_b')
  })
  after(async () => { await (await import('./pg')).getPool().end() })

  test('contas: pessoas, atividade e dados do $empresa; métrica e quebra por conta', async () => {
    const l = await pg.comoPessoa(ana, db => produto.contas(db, site)) as { conta: string; nome: string; pessoas: number }[]
    assert.deepEqual(l.map(c => [c.conta, c.nome, c.pessoas]).sort(), [['acme', 'Acme Ltda', 2], ['beta', 'Beta SA', 1]])
    const a = await pg.comoPessoa(ana, db => produto.conta(db, site, 'acme'))
    assert.equal((a.dados as { plano: string }).plano, 'pro'); assert.equal(a.pessoas.length, 2)
    const t = await pg.comoPessoa(ana, db => motor.tendencia(db, { tipo: 'tendencia', series: [{ evento: '$pageview', metrica: 'contas', filtros: [] }], intervalo: 'mes', filtros: [], comparar: false, ...periodo }, site))
    assert.equal(t.series[0].total, 2)
  })

  test('pesquisa: NPS, escolha e texto a partir dos eventos', async () => {
    const s = await pg.comoPessoa(ana, db => dados.criar(db, ana, 'pesquisas', { property_id: site, name: 'NPS', ativo: true, perguntas: [
      { tipo: 'nps', texto: 'Recomendaria?' }, { tipo: 'escolha', texto: 'O que usa?', opcoes: ['Relatórios', 'Painéis'] }, { tipo: 'texto', texto: 'O que falta?' }] })) as { id: string }
    const prop = { id: site, workspace_id: 'org_a', domains: [] }
    const resp = (d: string, r: Record<string, unknown>) => [{ e: 'pesquisa_vista', d, t: ha(0, 3), p: { pesquisa: s.id } }, { e: 'pesquisa_respondida', d, t: ha(0, 2), p: { pesquisa: s.id, respostas: r } }]
    await coleta.gravarEventos(capture.toRows(prop, { k: 'otto_' + '0'.repeat(32), events: [...resp('p1', { 0: 10, 1: 'Relatórios', 2: 'Exportar PDF' }), ...resp('p2', { 0: 9, 1: 'Relatórios' }),
      ...resp('p3', { 0: 3, 1: 'Painéis' }), { e: 'pesquisa_vista', d: 'p4', t: ha(0, 2), p: { pesquisa: s.id } }, { e: 'pesquisa_fechada', d: 'p4', t: ha(0, 1), p: { pesquisa: s.id } }] }, { ua: 'Mozilla/5.0 Chrome/120', now: agora }))
    const r = await pg.comoPessoa(ana, db => produto.resultadoPesquisa(db, s.id))
    assert.deepEqual([r.vistas, r.respostas, r.fechadas, r.taxa_resposta], [4, 3, 1, 75])
    const [nps, escolha, texto] = r.perguntas as unknown as [{ nps: number; promotores: number; detratores: number }, { opcoes_contagem: { opcao: string; n: number }[] }, { textos: { texto: string }[] }]
    assert.equal(nps.nps, 33); assert.equal(nps.promotores, 2); assert.equal(nps.detratores, 1)
    assert.deepEqual(escolha.opcoes_contagem, [{ opcao: 'Relatórios', n: 2 }, { opcao: 'Painéis', n: 1 }])
    assert.equal(texto.textos[0].texto, 'Exportar PDF')
  })

  test('SQL: lê os eventos do site; não escreve, não vê outra empresa nem outras tabelas', async () => {
    const r = await produto.rodarSql(ana, site, "SELECT event, count(*)::int AS n FROM eventos WHERE event = '$erro' GROUP BY 1")
    assert.deepEqual(r.linhas, [{ event: '$erro', n: 3 }])
    const c = await produto.rodarSql(ana, site, 'WITH x AS (SELECT conta FROM contas) SELECT count(*)::int AS n FROM x')
    assert.equal((c.linhas[0] as { n: number }).n, 2)
    const outra = await produto.rodarSql(ana, site, 'SELECT count(*)::int AS n FROM analytics.events WHERE workspace_id = \'org_b\'')
    assert.equal((outra.linhas[0] as { n: number }).n, 0, 'as regras de acesso valem no SQL')
    await assert.rejects(produto.rodarSql(ana, site, "DELETE FROM analytics.events"), /leitura/)
    await assert.rejects(produto.rodarSql(ana, site, "SELECT 1; DELETE FROM analytics.events"), /Uma consulta/)
    await assert.rejects(produto.rodarSql(ana, site, "WITH d AS (DELETE FROM analytics.events RETURNING 1) SELECT * FROM d"), /leitura|Sem acesso/)
    await assert.rejects(produto.rodarSql(ana, site, 'SELECT * FROM analytics.properties'), /Sem acesso/)
    await assert.rejects(produto.rodarSql(ana, site, 'SELECT * FROM shared.usuarios'), /Sem acesso|Erro no SQL/)
    await assert.rejects(produto.rodarSql(ana, site, 'SELECT * FROM tabela_que_nao_existe'), /Erro no SQL/)
  })

  test('barra: token assinado, mapa e ação criada', async () => {
    const t = produto.tokenBarra(site)
    assert.equal(produto.lerTokenBarra(t), site)
    assert.equal(produto.lerTokenBarra(t.slice(0, -2) + 'xx'), null, 'assinatura errada')
    assert.equal(produto.lerTokenBarra(produto.tokenBarra(site, Date.now() - 3 * 3600000)), null, 'vencido')
    const a = await produto.criarAcaoDaBarra(site, { evento: 'clicou_plano', seletor: 'button.plano', pagina: '/plano', texto: 'Plano' })
    assert.equal((a as { evento: string }).evento, 'clicou_plano')
    const d = await produto.dadosBarra(site, '/plano', 'desktop')
    assert.equal(d.acoes.length, 1)
  })

  test('erros agrupados por mensagem e arquivo, com pessoas afetadas', async () => {
    const e = await pg.comoPessoa(ana, db => produto.erros(db, site, new Date(periodo.de), new Date(periodo.ate))) as { mensagem: string; vezes: number; pessoas: number }[]
    assert.deepEqual(e.map(x => [x.mensagem, x.vezes, x.pessoas]), [['x is undefined', 2, 2], ['Falha no fetch', 1, 1]])
  })

  test('ciclo de vida e frequência', async () => {
    const c = await pg.comoPessoa(ana, db => motor.ciclo(db, { tipo: 'ciclo', evento: 'relatorio', intervalo: 'semana', filtros: [], ...periodo }, site))
    const soma = (k: 'novos' | 'continuaram' | 'voltaram' | 'dormentes') => c.periodos.reduce((n, p) => n + p[k], 0)
    assert.equal(soma('novos'), 1, 'a1 novo na primeira semana'); assert.equal(soma('continuaram'), 1, 'e continuou na semana seguinte')
    assert.ok(soma('dormentes') <= -1, 'depois sumiu')
    const f = await pg.comoPessoa(ana, db => motor.frequencia(db, { tipo: 'frequencia', evento: '$pageview', intervalo: 'mes', filtros: [], ...periodo }, site))
    assert.equal(f.dias.length, 31); assert.ok(f.dias[0].pessoas >= 1)
  })

  test('correlação no funil: /casos ligado a converter, /ajuda a desistir', async () => {
    const r = await pg.comoPessoa(ana, db => motor.correlacaoFunil(db, { tipo: 'funil', passos: [{ evento: '$pageview', filtros: [{ campo: 'pagina', op: 'igual', valor: '/app' }] },
      { evento: 'assinou', filtros: [] }], janela_dias: 7, filtros: [], ...periodo }, site))
    assert.equal(r.convertidos, 2)
    assert.equal(r.ajudam[0].item, 'Viu /casos'); assert.equal(r.atrapalham[0].item, 'Viu /ajuda')
  })

  test('sobreposição de segmentos e previsão de compra', async () => {
    const s = await pg.comoPessoa(ana, db => produto.sobreposicao(db, site, [[{ campo: 'pagina', op: 'igual', valor: '/plano' }], [{ campo: 'evento', op: 'igual', valor: 'assinou' }]], new Date(periodo.de), new Date(periodo.ate)))
    assert.deepEqual(s.totais, [5, 2]); assert.deepEqual(s.regioes.find(r => r.segmentos.length === 2)?.pessoas, 2)
    const p = await pg.comoPessoa(ana, db => produto.previsaoCompra(db, site))
    assert.ok(p.pessoas.length > 0); assert.ok(p.pessoas.every(x => x.chance >= 0 && x.chance <= 100))
  })
})
