// O lado "Google Analytics" contra o Postgres de verdade: canais, sessões engajadas, novos e recorrentes, cidades,
// buscas internas, links externos e downloads, loja (receita, produtos), atribuição, filtros de segmento, vários sites
// e alertas. Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url

describe('Analytics: relatórios do painel geral', { skip: !url }, () => {
  let web: typeof import('./web'), pg: typeof import('./pg'), coleta: typeof import('./coleta'), dados: typeof import('./dados'), capture: typeof import('./capture'), alertas: typeof import('./alertas')
  const ana = { userId: 'ana', orgId: 'org_a' }
  let site = '', outro = ''
  const agora = new Date()
  const ha = (dias: number, min = 0) => new Date(agora.getTime() - dias * 86400000 - min * 60000).toISOString()
  const x = (): import('./web').Escopo => ({ ids: [site], de: new Date(agora.getTime() - 30 * 86400000), ate: new Date(agora.getTime() + 60000) })
  const rel = <R,>(nome: string, escopo = x(), o = {}) => pg.comoPessoa(ana, db => web.relatorio(db, nome, escopo, o)) as Promise<R[]>

  before(async () => {
    web = await import('./web'); pg = await import('./pg'); coleta = await import('./coleta'); dados = await import('./dados'); capture = await import('./capture'); alertas = await import('./alertas')
    site = ((await pg.comoPessoa(ana, db => dados.criar(db, ana, 'sites', { name: 'Loja GA', domains: ['loja.com'] }))) as { id: string }).id
    outro = ((await pg.comoPessoa(ana, db => dados.criar(db, ana, 'sites', { name: 'Blog GA', domains: ['blog.com'] }))) as { id: string }).id
    const ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120'
    const ev = (d: string, s: string, e: string, url: string, t: string, extra: { ref?: string; p?: Record<string, unknown> } = {}) => ({ e, d, s, t, url, ...(extra.ref ? { ref: extra.ref } : {}), ...(extra.p ? { p: extra.p } : {}) })
    const lote = (prop: string, dom: string, events: ReturnType<typeof ev>[], dias: number, cidade = 'São Paulo') =>
      coleta.gravarEventos(capture.toRows({ id: prop, workspace_id: 'org_a', domains: [dom] }, { k: 'otto_' + '0'.repeat(32), events }, { ua, country: 'BR', region: 'SP', city: cidade, now: new Date(agora.getTime() - dias * 86400000) }))
    // v1: chega pelo Google (orgânico) há 5 dias e volta direto hoje e compra (pedido 1, R$ 200).
    await lote(site, 'loja.com', [ev('v1', 'a1', '$pageview', 'https://loja.com/', ha(5, 30), { ref: 'https://www.google.com/' }),
      ev('v1', 'a1', '$pageview', 'https://loja.com/busca?q=T%C3%AAnis+azul', ha(5, 29)), ev('v1', 'a1', 'ver_produto', 'https://loja.com/p/tenis', ha(5, 28), { p: { itens: [{ id: 't1', nome: 'Tênis', preco: 100 }], valor: 100 } }),
      ev('v1', 'a1', '$pageleave', 'https://loja.com/p/tenis', ha(5, 27), { p: { engajado_ms: 25000, rolagem: 80 } })], 5)
    await lote(site, 'loja.com', [ev('v1', 'a2', '$pageview', 'https://loja.com/carrinho', ha(0, 20)),
      ev('v1', 'a2', 'adicionar_carrinho', 'https://loja.com/carrinho', ha(0, 19), { p: { itens: [{ id: 't1', nome: 'Tênis', preco: 100, quantidade: 2 }], valor: 200 } }),
      ev('v1', 'a2', 'compra', 'https://loja.com/obrigado', ha(0, 18), { p: { pedido: '1', valor: 200, itens: [{ id: 't1', nome: 'Tênis', preco: 100, quantidade: 2 }] } }),
      ev('v1', 'a2', 'compra', 'https://loja.com/obrigado', ha(0, 17), { p: { pedido: '1', valor: 200 } })], 0)
    // v2: Instagram pago (utm), uma página só, sai rápido; clica num link externo e baixa um PDF.
    await lote(site, 'loja.com', [ev('v2', 'b1', '$pageview', 'https://loja.com/?utm_source=instagram&utm_medium=cpc&utm_campaign=natal', ha(1, 10)),
      ev('v2', 'b1', '$link_externo', 'https://loja.com/', ha(1, 10), { p: { dominio: 'wa.me', url: 'https://wa.me/5511' } }),
      ev('v2', 'b1', '$download', 'https://loja.com/', ha(1, 10), { p: { arquivo: 'catalogo.pdf', url: 'https://loja.com/catalogo.pdf' } })], 1, 'Rio de Janeiro')
    // v3: newsletter (utm e-mail) compra R$ 50.
    await lote(site, 'loja.com', [ev('v3', 'c1', '$pageview', 'https://loja.com/?utm_source=newsletter&utm_medium=email', ha(2, 10)),
      ev('v3', 'c1', 'compra', 'https://loja.com/obrigado', ha(2, 9), { p: { pedido: '2', valor: 50, itens: [{ id: 'm1', nome: 'Meia', preco: 25, quantidade: 2 }] } })], 2)
    // Outro site da mesma empresa: um visitante.
    await lote(outro, 'blog.com', [ev('w1', 'd1', '$pageview', 'https://blog.com/', ha(1, 5))], 1)
  })
  after(async () => { await (await import('./pg')).getPool().end() })

  test('canais pela primeira página da sessão, com engajamento, conversões e receita', async () => {
    const c = Object.fromEntries((await rel<{ canal: string; sessoes: number; conversoes: number; receita: number }>('canais')).map(r => [r.canal, r]))
    assert.deepEqual(Object.keys(c).sort(), ['Busca orgânica', 'Direto', 'E-mail', 'Social pago'])
    assert.equal(c['Direto'].receita, 400, 'a compra repetida conta duas vezes na sessão; a loja deduplica por pedido')
    assert.equal(c['E-mail'].conversoes, 1); assert.equal(c['Social pago'].sessoes, 1)
  })

  test('totais: engajamento, rejeição, novos e recorrentes; filtro de segmento; vários sites', async () => {
    const [t] = await rel<{ sessoes: number; engajadas: number; rejeicao: number; sessoes_novas: number; sessoes_recorrentes: number; tempo_engajado_s: number }>('totais')
    assert.equal(t.sessoes, 4); assert.equal(t.sessoes_recorrentes, 1, 'v1 voltou'); assert.equal(t.sessoes_novas, 3)
    assert.equal(t.engajadas, 3, 'só a sessão do Instagram (uma página, rápida) não engajou'); assert.equal(t.rejeicao, 25)
    const [rio] = await rel<{ sessoes: number }>('totais', { ...x(), filtros: [{ campo: 'cidade', op: 'igual', valor: 'Rio de Janeiro' }] })
    assert.equal(rio.sessoes, 1)
    const [canal] = await rel<{ sessoes: number }>('totais', { ...x(), filtros: [{ campo: 'canal', op: 'igual', valor: 'E-mail' }] })
    assert.equal(canal.sessoes, 1)
    const [dois] = await rel<{ visitantes: number }>('totais', { ...x(), ids: [site, outro] })
    assert.equal(dois.visitantes, 4)
    const novos = await rel<{ grupo: string; nome: string; visitantes: number }>('novos')
    assert.deepEqual(novos.filter(n => n.grupo === 'frequencia').map(n => [n.nome, n.visitantes]), [['1 sessão', 2], ['2 sessões', 1]])
  })

  test('páginas com tempo engajado, cidades, buscas internas, links externos e downloads', async () => {
    const cid = await rel<{ cidade: string }>('cidades'); assert.deepEqual(cid.map(c => c.cidade).sort(), ['Rio de Janeiro', 'São Paulo'])
    const b = await rel<{ termo: string; vezes: number }>('buscas'); assert.deepEqual(b, [{ termo: 'tênis azul', vezes: 1, pessoas: 1 }])
    const s = await rel<{ tipo: string; nome: string }>('saidas'); assert.deepEqual(s.map(r => [r.tipo, r.nome]).sort(), [['download', 'catalogo.pdf'], ['link', 'wa.me']])
    const p = await rel<{ pagina: string; tempo_engajado_s: number | null }>('paginas')
    assert.ok(p.some(r => r.pagina === '/'))
  })

  test('loja: pedidos sem duplicar, ticket, produtos e atribuição', async () => {
    const [l] = await rel<{ pedidos: number; receita: number; ticket_medio: number }>('loja')
    assert.deepEqual([l.pedidos, l.receita, l.ticket_medio], [2, 250, 125])
    const prod = Object.fromEntries((await rel<{ produto: string; vendidos: number; receita: number; visualizacoes: number }>('produtos')).map(r => [r.produto, r]))
    assert.equal(prod['Tênis'].vendidos, 2); assert.equal(prod['Tênis'].receita, 200); assert.equal(prod['Tênis'].visualizacoes, 1); assert.equal(prod['Meia'].receita, 50)
    const at = (modelo: string) => rel<{ canal: string; conversoes: number; receita: number }>('atribuicao', x(), { modelo }).then(r => Object.fromEntries(r.map(a => [a.canal, a.conversoes])))
    // As duas linhas da compra 1 contam como conversões (eventos); o primeiro toque da v1 foi o Google.
    assert.deepEqual(await at('primeiro'), { 'Busca orgânica': 2, 'E-mail': 1 })
    assert.deepEqual(await at('ultimo'), { 'Busca orgânica': 2, 'E-mail': 1 }, 'último clique não direto')
    assert.deepEqual(await at('linear'), { 'Busca orgânica': 1, Direto: 1, 'E-mail': 1 })
    const cam = await rel<{ caminho: string }>('caminhos-canais'); assert.ok(cam.some(c => c.caminho === 'Busca orgânica → Direto'))
  })

  test('alertas: dispara quando cai em relação à média e não repete no mesmo dia', async () => {
    const a = await pg.comoPessoa(ana, db => dados.criar(db, ana, 'alertas', { property_id: site, name: 'Visitas caíram', metrica: 'visitantes', condicao: 'abaixo', valor: 5 })) as { id: string }
    const dia = new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10)
    const r1 = await alertas.verificarAlertas(dia, site), r2 = await alertas.verificarAlertas(dia, site)
    assert.equal(r1.disparos, 1); assert.equal(r2.disparos, 0)
    const lista = await pg.comoPessoa(ana, db => dados.listar(db, 'disparos', site)) as { alert_id: string; texto: string }[]
    assert.equal(lista[0].alert_id, a.id); assert.match(lista[0].texto, /abaixo de 5/)
    const an = await pg.comoPessoa(ana, db => dados.criar(db, ana, 'anotacoes', { property_id: site, dia, texto: 'Campanha de Natal' })) as { dia: string }
    assert.equal(an.dia, dia)
  })
})
