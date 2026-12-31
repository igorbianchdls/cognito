// Banco de teste da Clínica (e do Ecommerce e do PDV, tests/erp/ecommerce-banco.sh e pdv-banco.sh) num Postgres de verdade: a estrutura do ERP e do shared da produção (o catálogo dos testes
// do ERP) mais as migrações da clínica, com duas empresas e uma pessoa de cada papel.
//   PGHOST=localhost PGUSER=postgres PGPASSWORD=… node tests/clinica/banco.mjs clinica_test
import { readdirSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { restoreCatalog } from '../erp/evolution-fixture.mjs'

const raiz = new URL('../../', import.meta.url)
export const urlDoBanco = nome => {
  const { PGHOST = 'localhost', PGPORT = '5432', PGUSER = 'postgres', PGPASSWORD = '' } = process.env
  return `postgresql://${PGUSER}${PGPASSWORD ? ':' + encodeURIComponent(PGPASSWORD) : ''}@${PGHOST}:${PGPORT}/${nome}`
}

/** Cria (de novo) o banco e devolve a URL. */
export async function criarBanco(nome) {
  if (!/^(clinica|ecommerce|pdv)_[a-z0-9_]+$/.test(nome)) throw new Error('O banco de teste se chama clinica_…, ecommerce_… ou pdv_…')
  const admin = new pg.Client({ connectionString: urlDoBanco('postgres') })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${nome}`)
  await admin.end()
  const c = new pg.Client({ connectionString: urlDoBanco(nome) })
  await c.connect()
  // Os papéis são do servidor inteiro e podem já existir (outro banco de teste).
  const exec = sql => c.query(sql.replace(/CREATE ROLE (\w+)([^;]*);/g, (_, papel, opcoes) => `DO $papel$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${papel}') THEN CREATE ROLE ${papel}${opcoes}; END IF; END $papel$;`))
  await restoreCatalog(undefined, { exec, query: (sql, p) => c.query(sql, p) })
  await c.query(`CREATE SCHEMA IF NOT EXISTS storage;
    CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE SCHEMA IF NOT EXISTS crm;
    CREATE TABLE IF NOT EXISTS crm.wa_templates (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id text, name text, body text, variables jsonb, status text);
    GRANT erp_runtime TO CURRENT_USER`)
  // A memória das operações repetidas da API do ERP (migração 20261129210000_erp_api), que o catálogo não traz.
  await c.query('CREATE SCHEMA IF NOT EXISTS chaves; ' + /CREATE TABLE chaves\.repeticoes \([\s\S]*?\n\);/.exec(readFileSync(new URL('supabase/migrations/20261129210000_erp_api.sql', raiz), 'utf8'))[0])
  for (const f of readdirSync(new URL('supabase/migrations/', raiz)).filter(f => /_clinica_[a-z0-9_]+\.sql$/.test(f)).sort()) {
    try { await c.query(readFileSync(new URL('supabase/migrations/' + f, raiz), 'utf8')) } catch (e) { throw new Error(`${f}: ${e.message}`) }
  }
  // O PDV por cima do catálogo enquanto ele não o traz.
  if (!(await c.query(`SELECT to_regclass('erp.pdv_turnos') AS t`)).rows[0].t) await c.query(readFileSync(new URL('supabase/migrations/20270102100000_erp_pdv.sql', raiz), 'utf8'))
  if (!(await c.query(`SELECT 1 FROM shared.perfis_acesso WHERE id = 'caixa'`)).rows[0]) await c.query(readFileSync(new URL('supabase/migrations/20270102110000_erp_pdv_permissoes.sql', raiz), 'utf8'))
  // Magalu e TikTok Shop por cima do catálogo enquanto ele não as traz.
  if (!(await c.query(`SELECT 1 FROM pg_constraint WHERE conname = 'canais_venda_plataforma_check' AND pg_get_constraintdef(oid) LIKE '%tiktok_shop%'`)).rows[0]) await c.query(readFileSync(new URL('supabase/migrations/20270103100000_erp_ecommerce_magalu_tiktok.sql', raiz), 'utf8'))
  // Shopify, WooCommerce e VTEX: o mesmo.
  if (!(await c.query(`SELECT 1 FROM pg_constraint WHERE conname = 'canais_venda_plataforma_check' AND pg_get_constraintdef(oid) LIKE '%woocommerce%'`)).rows[0]) await c.query(readFileSync(new URL('supabase/migrations/20270104100000_erp_ecommerce_lojas_proprias.sql', raiz), 'utf8'))
  await c.query(`BEGIN;
    INSERT INTO shared.empresas (id, name, slug, clerk_organization_id) VALUES (1, 'Clínica A', 'clinica-a', 'org_a'), (2, 'Clínica B', 'clinica-b', 'org_b');
    INSERT INTO shared.usuarios (id, email, full_name, clerk_user_id) VALUES (1, 'dona@a.invalid', 'Dona da A', 'dona'), (2, 'medica@a.invalid', 'Dra. Médica', 'medica'),
      (3, 'recepcao@a.invalid', 'Recepção', 'recepcao'), (4, 'dono@b.invalid', 'Dono da B', 'dono_b'), (5, 'fora@a.invalid', 'Sem clínica', 'fora');
    INSERT INTO shared.usuarios_empresas (empresa_id, usuario_id, role, status, perfil_acesso_id) VALUES (1, 1, 'owner', 'active', 'administrador'), (1, 2, 'member', 'active', 'consulta'),
      (1, 3, 'member', 'active', 'vendas'), (2, 4, 'owner', 'active', 'administrador'), (1, 5, 'member', 'active', 'consulta');
    INSERT INTO erp.contas_financeiras (id, empresa_id, nome, tipo, saldo_inicial) VALUES (101, 1, 'Conta A', 'banco', 0);
    COMMIT;`)
  for (const [t, col] of (await c.query(`SELECT table_schema || '.' || table_name AS t, column_name AS col FROM information_schema.columns WHERE table_schema IN ('erp', 'shared') AND (is_identity = 'YES' OR column_default LIKE 'nextval%')`)).rows.map(r => [r.t, r.col])) {
    const seq = (await c.query('SELECT pg_get_serial_sequence($1, $2) AS s', [t, col])).rows[0].s
    if (seq) await c.query(`SELECT setval($1, GREATEST(1, (SELECT coalesce(max(${col}), 0) FROM ${t})), true)`, [seq])
  }
  await c.end()
  return urlDoBanco(nome)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(await criarBanco(process.argv[2] ?? 'clinica_test'))
