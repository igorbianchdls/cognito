// Gera tests/base/erp-catalogo.json: a estrutura atual dos schemas erp e shared da produção (colunas, restrições,
// índices, funções, gatilhos, regras de acesso, permissões e os perfis de acesso padrão), sem nenhum dado de empresa.
// Os testes do ERP montam um banco em memória a partir dele (tests/erp/evolution-fixture.mjs), então ele vai para o
// repositório e o CI roda os testes sem acesso à produção. Rode de novo depois de cada migração do ERP ou do shared.
//
//   node scripts/erp/gerar-catalogo-teste.mjs              # pela API do Supabase (SUPABASE_ACCESS_TOKEN)
//   node scripts/erp/gerar-catalogo-teste.mjs --banco      # pela conexão direta (SUPABASE_DB_URL do .env.local)
//
// Só consultas de metadados, numa transação somente leitura; nenhuma linha de cliente, venda ou título é lida.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const PROJETO = 'mtadnxqoqxzbdksktwdr'
const SAIDA = 'tests/base/erp-catalogo.json'
const consultas = {
  columns: `SELECT table_schema, table_name, column_name, data_type, udt_name, is_nullable, column_default, numeric_precision, numeric_scale, is_identity, is_generated, generation_expression FROM information_schema.columns WHERE table_schema IN ('erp','shared') ORDER BY table_schema,table_name,ordinal_position`,
  constraints: `SELECT n.nspname AS schema, t.relname AS table_name, c.conname AS name, c.contype AS type, c.convalidated AS validated, pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname IN ('erp','shared') ORDER BY 1,2,3`,
  indexes: `SELECT * FROM pg_indexes WHERE schemaname IN ('erp','shared') ORDER BY schemaname,tablename,indexname`,
  policies: `SELECT * FROM pg_policies WHERE schemaname IN ('erp','shared') ORDER BY schemaname,tablename,policyname`,
  rls: `SELECT n.nspname AS schema,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relkind,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('erp','shared') AND c.relkind IN ('r','p','v') ORDER BY 1,2`,
  triggers: `SELECT n.nspname AS schema,c.relname AS table_name,t.tgname AS name,t.tgenabled,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('erp','shared') AND NOT t.tgisinternal ORDER BY 1,2,3`,
  views: `SELECT * FROM pg_views WHERE schemaname IN ('erp','shared') ORDER BY schemaname,viewname`,
  functions: `SELECT n.nspname AS schema,p.proname AS name,p.prosecdef,p.proconfig,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('erp','shared') AND p.prokind='f' ORDER BY 1,2`,
  grants: `SELECT table_schema,table_name,grantee,privilege_type FROM information_schema.role_table_grants WHERE table_schema IN ('erp','shared') AND grantee IN ('anon','authenticated','erp_runtime','PUBLIC') ORDER BY 1,2,3,4`,
  // Permissões só em algumas colunas (ex.: UPDATE(status,...)): as que a tabela inteira não já concede.
  columnGrants: `SELECT c.table_schema,c.table_name,c.column_name,c.grantee,c.privilege_type FROM information_schema.column_privileges c
    WHERE c.table_schema IN ('erp','shared') AND c.grantee IN ('anon','authenticated','erp_runtime','PUBLIC')
    AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants t WHERE t.table_schema=c.table_schema AND t.table_name=c.table_name AND t.grantee=c.grantee AND t.privilege_type=c.privilege_type)
    ORDER BY 1,2,4,5,3`,
  // Configuração de referência (não são dados de empresas): os perfis de acesso padrão e suas capacidades.
  perfis: `SELECT id, nome FROM shared.perfis_acesso WHERE id IN ('administrador','financeiro','vendas','compras','estoque','consulta','contador','caixa') ORDER BY id`,
  permissoes: `SELECT perfil_acesso_id, capability FROM shared.permissoes_perfil WHERE perfil_acesso_id IN ('administrador','financeiro','vendas','compras','estoque','consulta','contador','caixa') ORDER BY 1, 2`,
  roles: `SELECT rolname,rolbypassrls,rolsuper FROM pg_roles WHERE rolname IN ('postgres','erp_runtime','anon','authenticated')`,
  // Migrações já aplicadas quando o catálogo foi gerado: tests/base/migracoes.test.ts pede um catálogo novo quando
  // surge migração do ERP ou do shared que não está aqui.
  migracoes: `SELECT version FROM supabase_migrations.schema_migrations ORDER BY 1`,
}

// curl, e não fetch: respeita o proxy da máquina (HTTPS_PROXY), como nos ambientes de nuvem do Claude.
async function pelaApi(sql) {
  const token = process.env.SUPABASE_ACCESS_TOKEN ?? 'dummy'
  const saida = execFileSync('curl', ['-s', '-X', 'POST', '-H', `Authorization: Bearer ${token}`, '-H', 'content-type: application/json',
    `https://api.supabase.com/v1/projects/${PROJETO}/database/query`, '--data-binary', '@-'], { input: JSON.stringify({ query: sql }), maxBuffer: 64 * 1024 * 1024 }).toString()
  const corpo = JSON.parse(saida)
  if (!Array.isArray(corpo)) throw new Error(`API do Supabase: ${saida.slice(0, 200)}`)
  return corpo
}

async function peloBanco() {
  const [{ default: pg }, { default: dotenv }] = await Promise.all([import('pg'), import('dotenv')])
  const env = dotenv.parse(readFileSync('.env.local'))
  const client = new pg.Client({ connectionString: env.SUPABASE_DB_URL, ssl: { ca: readFileSync('certificates/supabase-prod-ca-2021.crt', 'utf8'), rejectUnauthorized: true } })
  await client.connect(); await client.query('BEGIN READ ONLY')
  return { consulta: async sql => (await client.query(sql)).rows, fim: async () => { await client.query('ROLLBACK'); await client.end() } }
}

const banco = process.argv.includes('--banco') ? await peloBanco() : { consulta: pelaApi, fim: async () => {} }
try {
  const catalogo = { date: new Date().toISOString(), scope: 'catalogos erp/shared; sem dados comerciais' }
  for (const [chave, sql] of Object.entries(consultas)) catalogo[chave] = await banco.consulta(sql)
  writeFileSync(SAIDA, JSON.stringify(catalogo, null, 1) + '\n')
  console.log(JSON.stringify({ saida: SAIDA, data: catalogo.date, quantidades: Object.fromEntries(Object.keys(consultas).map(k => [k, catalogo[k].length])) }))
} catch (erro) {
  // Sem imprimir configuração ou valores de conexão.
  console.error('Falha ao ler a estrutura:', erro.code || erro.message)
  process.exitCode = 1
} finally { await banco.fim() }
