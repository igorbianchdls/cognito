// O sino do Otto (shared.notificacoes) num Postgres de verdade: o CRM grava, cada pessoa só vê e marca os seus, e quem não
// é da empresa é recusado. Precisa do banco de tests/base/test-db.sh (INBOX_TEST_DB_URL).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const url = process.env.INBOX_TEST_DB_URL
if (!url) { console.log('Skipped: INBOX_TEST_DB_URL não definido'); process.exit(0) }
process.env.SUPABASE_DB_URL = url

async function main() {
  const { doServidor, getPool } = await import('../../src/products/plataforma/server/pg')
  const { listarAvisos, marcarLidos } = await import('../../src/products/plataforma/server/avisos')
  const { avisarNoSino } = await import('../../src/products/crm/server/core/sino')
  const service = <R,>(sql: string, p?: unknown[]) => doServidor(db => db.query<R>(sql, p))
  const tag = randomUUID().slice(0, 8), org = 'org_A', dona = { userId: 'u_owner', orgId: org }, membro = { userId: 'u_member', orgId: org }
  const aviso = (user: string, n: number) => avisarNoSino(service as Parameters<typeof avisarNoSino>[0], { ws: org, user, texto: `Aviso ${n} ${tag}`, link: '/crm/atividades', chave: `${tag}:${user}:${n}` })
  try {
    assert.equal(await aviso('u_owner', 1), true); assert.equal(await aviso('u_owner', 2), true); assert.equal(await aviso('u_member', 1), true)
    assert.equal(await aviso('u_owner', 1), false, 'a mesma chave não repete o aviso')
    const meus = async (c: typeof dona) => (await listarAvisos(c)).avisos.filter(a => a.texto.endsWith(tag))
    const lista = await meus(dona)
    assert.deepEqual(lista.map(a => a.link), ['/crm/atividades', '/crm/atividades'])
    assert.equal((await meus(membro)).length, 1, 'cada pessoa só vê os seus')

    await marcarLidos(membro, [lista[0].id])
    assert.equal((await meus(dona)).filter(a => a.lida_em).length, 0, 'ninguém marca o aviso de outra pessoa')
    await marcarLidos(dona, [lista[0].id])
    assert.equal((await meus(dona)).filter(a => a.lida_em).length, 1)
    await marcarLidos(dona, 'todos')
    assert.equal((await listarAvisos(dona)).nao_lidos, 0)
    assert.equal((await meus(membro)).filter(a => !a.lida_em).length, 1, '"todos" são só os da pessoa')

    await assert.rejects(listarAvisos({ userId: 'u_owner', orgId: 'org_B' }), (e: { status: number }) => e.status === 403, 'outra empresa')
    await assert.rejects(marcarLidos({ userId: 'u_susp', orgId: org }, 'todos'), (e: { status: number }) => e.status === 403, 'acesso suspenso')
    const [g] = await service<{ le: boolean }>("SELECT has_table_privilege('authenticated', 'shared.notificacoes', 'SELECT') AS le")
    assert.equal(g.le, false, 'a tabela não é aberta ao navegador')
    console.log('Sino: ok')
  } finally {
    await service('DELETE FROM shared.notificacoes WHERE chave LIKE $1', [tag + ':%'])
    await getPool().end()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
