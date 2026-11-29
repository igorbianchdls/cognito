// Teste de carga do Analytics: um site pequeno de verdade (200 mil eventos, 6 mil visitantes, 25 mil sessões em 90 dias),
// lido como a pessoa (com as regras de acesso), e cada relatório e consulta precisa responder em até 2 segundos. Pegou
// uma regra de acesso chamada linha a linha (22 s numa contagem) e consultas de "novo ou recorrente" quadráticas.
// Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url
const LIMITE_MS = Number(process.env.ANALYTICS_CARGA_LIMITE_MS ?? 2000)

describe('Analytics com volume (200 mil eventos)', { skip: !url }, () => {
  let pg: typeof import('./pg'), web: typeof import('./web'), motor: typeof import('./motor'), produto: typeof import('./produto')
  const ana = { userId: 'ana', orgId: 'org_a' }, edu = { userId: 'edu', orgId: 'org_b' }
  const site = '22222222-2222-2222-2222-222222222222'
  const de = new Date(Date.now() - 30 * 86400000), ate = new Date(Date.now() + 60000)
  const per = { de: de.toISOString(), ate: ate.toISOString() }

  before(async () => {
    pg = await import('./pg'); web = await import('./web'); motor = await import('./motor'); produto = await import('./produto')
    await pg.doServidor(async db => {
      await db.query(`INSERT INTO analytics.properties (id, workspace_id, name, domains) VALUES ($1, 'org_a', 'Carga', '{}') ON CONFLICT DO NOTHING`, [site])
      await db.query(`INSERT INTO analytics.events (event_id, property_id, workspace_id, event, "timestamp", distinct_id, user_id, session_id, url, host, path, utm_source, utm_medium, referrer_host,
          device, browser, os, country, city, properties)
        SELECT gen_random_uuid(), $1, 'org_a', (ARRAY['$pageview','$pageview','$pageview','$autocapture','$autocapture','$pageleave','ver_produto','adicionar_carrinho','compra'])[1 + floor(random() * 9)::int],
          now() - (s.dia || ' days')::interval - (e.n || ' minutes')::interval, 'v' || s.vis, CASE WHEN s.vis % 7 = 0 THEN 'u' || s.vis END, 's' || s.id,
          'https://carga.com/p' || (e.n % 30) || CASE WHEN e.n = 3 THEN '?q=tenis' ELSE '' END, 'carga.com', '/p' || (e.n % 30),
          (ARRAY[NULL,'google','instagram','newsletter',NULL])[1 + s.id % 5], (ARRAY[NULL,'cpc',NULL,'email',NULL])[1 + s.id % 5], (ARRAY[NULL,NULL,NULL,NULL,'www.google.com'])[1 + s.id % 5],
          (ARRAY['desktop','mobile','mobile'])[1 + s.vis % 3], 'Chrome', 'Android', 'BR', (ARRAY['São Paulo','Rio de Janeiro','Curitiba'])[1 + s.vis % 3],
          CASE WHEN random() < 0.15 THEN jsonb_build_object('valor', (random() * 200)::int, 'engajado_ms', (random() * 60000)::int, 'x', 0.5, 'y', 300) END
        FROM (SELECT g AS id, (g * 7919) % 6000 AS vis, g % 90 AS dia FROM generate_series(1, 25000) g) s, LATERAL generate_series(1, 8) e(n)`, [site])
      await db.query('ANALYZE analytics.events')
    })
  })
  after(async () => { await pg.doServidor(db => db.query('DELETE FROM analytics.properties WHERE id = $1', [site])); await pg.getPool().end() })

  const medir = async (nome: string, f: (db: import('./pg').Db) => Promise<unknown>) => {
    const t = Date.now()
    await pg.comoPessoa(ana, f)
    const ms = Date.now() - t
    assert.ok(ms <= LIMITE_MS, `${nome}: ${ms} ms (limite ${LIMITE_MS} ms)`)
    return ms
  }

  test('regras de acesso: a contagem não é linha a linha, e outra empresa continua sem ver', async () => {
    await medir('contagem com as regras', db => db.query('SELECT count(*) FROM analytics.events WHERE property_id = $1', [site]))
    assert.equal((await pg.comoPessoa(edu, db => db.query<{ n: number }>('SELECT count(*)::int AS n FROM analytics.events WHERE property_id = $1', [site])))[0].n, 0)
    // Alguém que diz ser da empresa A sem ser membro dela também não vê.
    assert.equal((await pg.comoPessoa({ userId: 'edu', orgId: 'org_a' }, db => db.query<{ n: number }>('SELECT count(*)::int AS n FROM analytics.events WHERE property_id = $1', [site])))[0].n, 0)
  })

  test('relatórios do painel geral', async () => {
    const x = { ids: [site], de, ate }
    for (const r of ['resumo', 'totais', 'canais', 'origens', 'campanhas', 'paginas', 'entradas', 'aparelhos', 'cidades', 'novos', 'buscas', 'saidas', 'eventos', 'loja', 'produtos', 'atribuicao', 'caminhos-canais', 'tempo-real'])
      await medir(`relatório ${r}`, db => web.relatorio(db, r, x))
  })

  test('insights, pessoas, mapa e explorações', async () => {
    await medir('tendência com quebra e comparação', db => motor.tendencia(db, { tipo: 'tendencia', series: [{ evento: '$pageview', metrica: 'pessoas', filtros: [] }], intervalo: 'dia', quebra: 'canal', filtros: [], comparar: true, ...per }, site))
    await medir('funil', db => motor.funil(db, { tipo: 'funil', passos: ['ver_produto', 'adicionar_carrinho', 'compra'].map(evento => ({ evento, filtros: [] })), janela_dias: 7, filtros: [], ...per }, site))
    await medir('correlação no funil', db => motor.correlacaoFunil(db, { tipo: 'funil', passos: ['ver_produto', 'compra'].map(evento => ({ evento, filtros: [] })), janela_dias: 7, filtros: [], ...per }, site))
    await medir('retenção', db => motor.retencao(db, { tipo: 'retencao', inicial: { evento: '$pageview', filtros: [] }, retorno: { evento: '$pageview', filtros: [] }, intervalo: 'semana', periodos: 8, filtros: [], ...per }, site))
    await medir('caminhos', db => motor.caminhos(db, { tipo: 'caminhos', pagina: '/p1', direcao: 'depois', passos: 4, filtros: [], ...per }, site))
    await medir('ciclo de vida', db => motor.ciclo(db, { tipo: 'ciclo', evento: '$pageview', intervalo: 'semana', filtros: [], ...per }, site))
    await medir('frequência', db => motor.frequencia(db, { tipo: 'frequencia', evento: '$pageview', intervalo: 'semana', filtros: [], ...per }, site))
    await medir('pessoas', db => motor.pessoas(db, site, {}))
    await medir('perfil de uma pessoa', db => motor.pessoa(db, site, 'u7'))
    await medir('mapa de calor', db => motor.mapaDeCalor(db, site, { pagina: '/p1', aparelho: 'mobile', de, ate }))
    await medir('catálogo de eventos', db => motor.eventosConhecidos(db, site))
    await medir('sobreposição', db => produto.sobreposicao(db, site, [[{ campo: 'aparelho', op: 'igual', valor: 'mobile' }], [{ campo: 'evento', op: 'igual', valor: 'compra' }]], de, ate))
    await medir('previsão de compra', db => produto.previsaoCompra(db, site))
  })
})
