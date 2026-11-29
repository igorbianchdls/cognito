// API v1 do Analytics com chave de API, contra o Postgres de verdade e a rota de verdade: a chave age como quem a criou,
// só na empresa dela e só com os escopos que tem; revogada, ou se a pessoa sai da empresa, para de funcionar; limite por
// minuto; e a especificação cobre todas as operações (os mesmos nomes do conector). Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url
process.env.OTTO_API_LIMITE_MINUTO = '30'

describe('API v1 do Analytics com chaves', { skip: !url }, () => {
  let pg: typeof import('./pg'), chaves: typeof import('./chaves'), dados: typeof import('./dados'), ops: typeof import('./operacoes')
  let rota: typeof import('../../../app/api/analytics/v1/[[...caminho]]/route')
  const ana = { userId: 'ana', orgId: 'org_a' }, vic = { userId: 'vic', orgId: 'org_a' }, edu = { userId: 'edu', orgId: 'org_b' }
  let site = '', alheio = '', leitura = '', escrita = '', deVic = '', deEdu = ''

  const pedir = async (metodo: string, caminho: string, o: { chave?: string; corpo?: unknown } = {}) => {
    const partes = caminho.split('?')[0].split('/').filter(Boolean)
    const req = new Request(`http://localhost/api/analytics/v1${caminho}`, { method: metodo, headers: { ...(o.chave ? { authorization: `Bearer ${o.chave}` } : {}), 'content-type': 'application/json' },
      ...(o.corpo !== undefined ? { body: JSON.stringify(o.corpo) } : {}) })
    const fn = (rota as unknown as Record<string, (r: Request, c: { params: Promise<{ caminho?: string[] }> }) => Promise<Response>>)[metodo]
    const res = await fn(req, { params: Promise.resolve({ caminho: partes.map(decodeURIComponent) }) })
    return { status: res.status, corpo: await res.json() as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  before(async () => {
    pg = await import('./pg'); chaves = await import('./chaves'); dados = await import('./dados'); ops = await import('./operacoes')
    rota = await import('../../../app/api/analytics/v1/[[...caminho]]/route')
    site = ((await pg.comoPessoa(ana, db => dados.criar(db, ana, 'sites', { name: 'API', domains: ['api.com'] }))) as { id: string }).id
    alheio = ((await pg.comoPessoa(edu, db => dados.criar(db, edu, 'sites', { name: 'Alheio', domains: ['x.com'] }))) as { id: string }).id
    await pg.doServidor(db => db.query(`INSERT INTO analytics.events (event_id, property_id, workspace_id, event, "timestamp", distinct_id, session_id, path, url, host)
      SELECT gen_random_uuid(), $1, 'org_a', '$pageview', now() - (g || ' hours')::interval, 'v' || (g % 3), 's' || g, '/p', 'https://api.com/p', 'api.com' FROM generate_series(1, 9) g`, [site]))
    leitura = (await chaves.criarChave(ana, 'Planilha', ['analytics:leitura'])).segredo
    escrita = (await chaves.criarChave(ana, 'Script', ['analytics:leitura', 'analytics:escrita'])).segredo
    deVic = (await chaves.criarChave({ userId: 'bia', orgId: 'org_a' }, 'Da Bia', ['analytics:leitura', 'analytics:escrita'])).segredo
    deEdu = (await chaves.criarChave(edu, 'Edu', ['analytics:leitura'])).segredo
  })
  after(async () => { await pg.doServidor(async db => { await db.query('DELETE FROM analytics.properties WHERE id = ANY($1)', [[site, alheio]]); await db.query('DELETE FROM chaves.chaves_api') }); await pg.getPool().end() })

  test('a chave só aparece uma vez: guardado só o hash, e a lista não mostra o hash', async () => {
    assert.match(leitura, /^otto_sk_[0-9a-f]{40}$/)
    const [linha] = await pg.doServidor(db => db.query<{ hash: string; prefixo: string }>('SELECT hash, prefixo FROM chaves.chaves_api WHERE nome = $1', ['Planilha']))
    assert.equal(linha.hash, chaves.hashDaChave(leitura)); assert.equal(linha.prefixo, leitura.slice(0, 12))
    const lista = await chaves.listarChaves(ana)
    assert.equal(lista.length, 3, 'as chaves da empresa A (a do Edu é de outra empresa)')
    assert.ok(lista.every(c => !('hash' in c)))
    await assert.rejects(pg.comoPessoa(ana, db => db.query('SELECT hash FROM chaves.chaves_api')), /permission denied/)
    await assert.rejects(chaves.criarChave(vic, 'Viewer', ['analytics:leitura']), /row-level security|violates/, 'quem só visualiza não cria chave')
  })

  test('leitura com chave: sites, relatório e consulta; sem chave ou com chave errada, 401', async () => {
    const s = await pedir('GET', '/sites', { chave: leitura })
    assert.equal(s.status, 200); const ids = s.corpo.sites.map((x: { id: string }) => x.id); assert.ok(ids.includes(site) && !ids.includes(alheio))
    const t = await pedir('GET', `/sites/${site}/relatorios/totais`, { chave: leitura })
    assert.equal(t.status, 200); assert.equal(Number(t.corpo.linhas[0].visitantes), 3)
    const tend = await pedir('POST', `/sites/${site}/consultas/tendencia`, { chave: leitura, corpo: { series: [{ evento: '$pageview' }] } })
    assert.equal(tend.status, 200); assert.equal(tend.corpo.series[0].total, 9)
    const seg = await pedir('GET', `/sites/${site}/relatorios/totais?segmento=${encodeURIComponent(JSON.stringify([{ campo: 'pagina', valor: '/nada' }]))}`, { chave: leitura })
    assert.equal(seg.status, 200); assert.equal(Number(seg.corpo.linhas[0].visitantes ?? 0), 0, 'segmento em JSON na URL')
    assert.equal((await pedir('GET', '/sites', { chave: 'otto_sk_' + '0'.repeat(40) })).status, 401)
    assert.equal((await pedir('GET', '/sites', { chave: 'qualquer' })).status, 401)
    assert.equal((await pedir('GET', `/sites/${site}/relatorios/naoexiste`, { chave: leitura })).status, 400)
    assert.equal((await pedir('DELETE', '/sites', { chave: leitura })).status, 405)
    assert.equal((await pedir('GET', '/nada', { chave: leitura })).status, 404)
  })

  test('escopo: a chave de leitura não altera nada; a de escrita cria', async () => {
    const r = await pedir('POST', `/sites/${site}/anotacoes`, { chave: leitura, corpo: { dia: '2026-11-20', texto: 'x' } })
    assert.equal(r.status, 403); assert.match(r.corpo.erro, /escopo analytics:escrita/)
    const ok = await pedir('POST', `/sites/${site}/anotacoes`, { chave: escrita, corpo: { dia: '2026-11-20', texto: 'Lançamento' } })
    assert.equal(ok.status, 200); assert.equal(ok.corpo.anotacao.texto, 'Lançamento')
    const ins = await pedir('POST', `/sites/${site}/insights`, { chave: escrita, corpo: { nome: 'Visitas', tipo: 'tendencia', definicao: { series: [{ evento: '$pageview' }] } } })
    assert.equal(ins.status, 200)
    const rodado = await pedir('GET', `/sites/${site}/insights/${ins.corpo.insight.id}?dias=2`, { chave: leitura })
    assert.equal(rodado.status, 200); assert.equal(rodado.corpo.resultado.series[0].total, 9)
    assert.equal((await pedir('POST', `/sites/${site}/anotacoes`, { chave: escrita, corpo: { dia: 'ontem', texto: 'x' } })).status, 400)
    assert.equal((await pedir('POST', `/sites/${site}/anotacoes`, { chave: escrita, corpo: { dia: '2026-11-20', texto: 'x', extra: 1 } })).status, 400, 'campo desconhecido')
  })

  test('outra empresa: a chave do Edu não vê o site da empresa A, e a da Ana não vê o do Edu', async () => {
    assert.equal((await pedir('GET', `/sites/${site}/relatorios/totais`, { chave: deEdu })).status, 404)
    assert.equal((await pedir('GET', `/sites/${alheio}/relatorios/totais`, { chave: leitura })).status, 404)
    const deles = (await pedir('GET', '/sites', { chave: deEdu })).corpo.sites.map((x: { id: string }) => x.id); assert.ok(deles.includes(alheio) && !deles.includes(site))
  })

  test('a chave segue o perfil de quem criou: virou só leitura, não altera; saiu da empresa, para', async () => {
    assert.equal((await pedir('POST', `/sites/${site}/anotacoes`, { chave: deVic, corpo: { dia: '2026-11-21', texto: 'Bia' } })).status, 200)
    await pg.doServidor(db => db.query("UPDATE shared.usuarios_empresas SET role = 'viewer' WHERE usuario_id = 2"))
    const r = await pedir('POST', `/sites/${site}/anotacoes`, { chave: deVic, corpo: { dia: '2026-11-21', texto: 'Bia 2' } })
    assert.equal(r.status, 403, JSON.stringify(r.corpo))
    assert.equal((await pedir('GET', '/sites', { chave: deVic })).status, 200, 'ler continua')
    await pg.doServidor(db => db.query("UPDATE shared.usuarios_empresas SET status = 'removed' WHERE usuario_id = 2"))
    const fora = await pedir('GET', '/sites', { chave: deVic })
    assert.equal(fora.status, 401); assert.match(fora.corpo.erro, /não tem mais acesso/)
    await pg.doServidor(db => db.query("UPDATE shared.usuarios_empresas SET status = 'active', role = 'member' WHERE usuario_id = 2"))
  })

  test('ERP: a chave só do Analytics não entra na API do ERP; com escopo do ERP passa da autenticação', async () => {
    const erp = await import('../../../app/api/erp/v1/[[...caminho]]/route')
    const pedirErp = async (chave: string, caminho: string[]) => {
      const res = await erp.GET(new Request(`http://localhost/api/erp/v1/${caminho.join('/')}`, { headers: { authorization: `Bearer ${chave}` } }), { params: Promise.resolve({ caminho }) })
      return { status: res.status, corpo: await res.json() as { error: { code: string } } }
    }
    const r = await pedirErp(leitura, ['clientes'])
    assert.equal(r.status, 403); assert.equal(r.corpo.error.code, 'INSUFFICIENT_SCOPE')
    assert.equal((await pedirErp('otto_sk_' + 'f'.repeat(40), ['clientes'])).status, 401)
    assert.equal((await pedirErp(leitura, ['nao-existe'])).status, 404)
    const comErp = (await chaves.criarChave(ana, 'ERP', ['erp:leitura'])).segredo
    // O banco local das Notas não tem o ERP: passar da chave basta aqui (o ERP é testado no teste HTTP do ERP).
    const e = await pedirErp(comErp, ['clientes'])
    assert.notEqual(e.corpo.error?.code, 'INSUFFICIENT_SCOPE'); assert.notEqual(e.status, 401)
  })

  test('revogar para na hora; o último uso fica registrado', async () => {
    const [k] = await pg.doServidor(db => db.query<{ id: string; ultimo_uso: string | null }>('SELECT id, ultimo_uso FROM chaves.chaves_api WHERE nome = $1', ['Script']))
    assert.ok(k.ultimo_uso)
    await assert.rejects(chaves.revogarChave(edu, k.id), /não encontrada/, 'outra empresa não revoga')
    await chaves.revogarChave(ana, k.id)
    const r = await pedir('GET', '/sites', { chave: escrita })
    assert.equal(r.status, 401); assert.match(r.corpo.erro, /revogada/)
  })

  test('limite por minuto: acima dele, 429', async () => {
    let ultimo = 0
    for (let i = 0; i < 32; i++) ultimo = (await pedir('GET', '/sites', { chave: deEdu })).status
    assert.equal(ultimo, 429)
  })

  test('especificação OpenAPI: uma rota para cada operação, todas com descrição, e os nomes do conector', async () => {
    const s = await pedir('GET', '/openapi.json')
    assert.equal(s.status, 200)
    const operacoes = Object.values(s.corpo.paths as Record<string, Record<string, { operationId: string; description: string; 'x-ferramenta-mcp': string; parameters: { description?: string }[]
      requestBody?: { content: { 'application/json': { schema: { properties: Record<string, { description?: string }> } } } } }>>).flatMap(p => Object.values(p))
    assert.equal(operacoes.length, ops.OPERACOES.length)
    assert.ok(ops.OPERACOES.length >= 70)
    assert.equal(new Set(operacoes.map(o => o.operationId)).size, operacoes.length)
    for (const o of operacoes) {
      assert.ok(o.description.length > 20, o.operationId)
      assert.match(o['x-ferramenta-mcp'], /^analytics_[a-z_]+$/)
      for (const p of o.parameters) assert.ok(p.description, `${o.operationId}: parâmetro sem descrição`)
      for (const [k, p] of Object.entries(o.requestBody?.content['application/json'].schema.properties ?? {})) assert.ok(p.description, `${o.operationId}.${k} sem descrição`)
    }
  })
})
