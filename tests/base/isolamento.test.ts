// Isolamento entre empresas, em todas as tabelas de uma vez: toda tabela com workspace_id que o navegador (papel
// authenticated) consegue ler precisa ter as regras de acesso ligadas e ao menos uma regra; e uma pessoa de outra
// empresa não enxerga nenhuma linha. Uma tabela nova sem regra de acesso faz este teste falhar.
//   WORKSPACE_TEST_DB_URL=postgres://postgres:postgres@localhost:5432/otto_test npm run test:isolamento
// Rode depois dos testes de banco (no CI vem por último), para as tabelas já terem linhas de outras empresas.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import pg from 'pg'

const url = process.env.WORKSPACE_TEST_DB_URL
const db = url ? new pg.Client({ connectionString: url }) : null
type Tabela = { schema: string; tabela: string; rls: boolean; regras: number; le: boolean; linhas: number }
let tabelas: Tabela[] = []

describe('Isolamento entre empresas (todas as tabelas)', { skip: db ? false : 'defina WORKSPACE_TEST_DB_URL (tests/base/test-db.sh)' }, () => {
  before(async () => {
    await db!.connect()
    const rows: Omit<Tabela, 'linhas'>[] = (await db!.query(`
      SELECT n.nspname AS schema, c.relname AS tabela, c.relrowsecurity AS rls,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS regras,
        has_table_privilege('authenticated', c.oid, 'SELECT') AS le
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped)
      ORDER BY 1, 2`)).rows
    tabelas = []
    for (const t of rows) {
      const n: number = (await db!.query(`SELECT count(*)::int AS n FROM ${q(t.schema)}.${q(t.tabela)}`)).rows[0].n
      tabelas.push({ ...t, linhas: n })
    }
  })
  after(async () => { await db?.end() })

  test('há tabelas com workspace_id para conferir', () => {
    assert.ok(tabelas.length >= 20, `só ${tabelas.length} tabelas; o banco de teste tem as migrações?`)
  })

  test('toda tabela que o navegador lê tem as regras de acesso (RLS) ligadas', () => {
    // RLS ligado sem nenhuma regra fecha a tabela toda (ninguém lê): só conta como aberta a tabela com RLS desligado.
    const sem = tabelas.filter(t => t.le && !t.rls).map(t => `${t.schema}.${t.tabela} (rls ${t.rls ? 'ligado' : 'desligado'}, ${t.regras} regras)`)
    assert.deepEqual(sem, [], 'tabelas abertas ao papel authenticated sem regra de acesso')
  })

  test('uma pessoa de outra empresa não vê nenhuma linha', async () => {
    const vistas: string[] = []
    await db!.query('BEGIN')
    try {
      await db!.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: 'user_intruso', role: 'authenticated', o: { id: 'org_intrusa' }, org_id: 'org_intrusa' })])
      await db!.query("SET LOCAL role authenticated")
      for (const t of tabelas.filter(x => x.le)) {
        await db!.query('SAVEPOINT s')
        try {
          const n: number = (await db!.query(`SELECT count(*)::int AS n FROM ${q(t.schema)}.${q(t.tabela)}`)).rows[0].n
          if (n > 0) vistas.push(`${t.schema}.${t.tabela}: ${n} de ${t.linhas} linhas`)
          await db!.query('RELEASE SAVEPOINT s')
        } catch (e) {
          await db!.query('ROLLBACK TO SAVEPOINT s')
          // Sem permissão no schema também é "não vê"; qualquer outro erro é problema de verdade.
          if (!/permission denied/.test((e as Error).message)) throw new Error(`${t.schema}.${t.tabela}: ${(e as Error).message}`)
        }
      }
    } finally { await db!.query('ROLLBACK') }
    assert.deepEqual(vistas, [], 'linhas visíveis para outra empresa')
    const comDados = tabelas.filter(t => t.le && t.linhas > 0).length
    console.log(`  ${tabelas.length} tabelas com workspace_id; ${tabelas.filter(t => t.le).length} lidas pelo navegador; ${comDados} com linhas de outras empresas conferidas`)
  })
})

function q(nome: string) { return '"' + nome.replace(/"/g, '""') + '"' }
