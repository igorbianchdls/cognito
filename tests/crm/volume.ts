// CRM com volume: 50 mil contatos, 2 mil empresas, 10 mil negócios e 20 mil atividades numa empresa; cada operação
// principal da API (como a pessoa, com as regras de acesso) precisa responder no limite.
//   INBOX_TEST_DB_URL=postgres://… pnpm crm:volume   (CRM_VOLUME_LIMITE_MS, padrão 2000)
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

const url = process.env.INBOX_TEST_DB_URL
if (!url) { console.log(JSON.stringify({ status: 'skipped (INBOX_TEST_DB_URL)' })); process.exit(0) }
const LIMITE = Number(process.env.CRM_VOLUME_LIMITE_MS ?? 2000)

async function main() {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const { OPERACOES_CRM } = await import('../../src/products/crm/server/api/operacoes')
  const { executarOperacaoCrm } = await import('../../src/products/crm/server/api/apiV1')
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  const db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []) => (await pool.query(q, p)).rows
  const tag = randomBytes(3).toString('hex'), org = 'org_vol_' + tag, quem = { userId: 'u_vol_' + tag, orgId: org }
  const e = 6e9 + Math.floor(Math.random() * 1e9), u = 6e9 + Math.floor(Math.random() * 1e9)
  await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [e, org])
  await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, quem.userId])
  await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, 'owner', 'active')`, [u, e])
  const tempos: Record<string, number> = {}
  const rodar = async (id: string, entrada: Record<string, unknown> = {}, limite = LIMITE) => {
    const op = OPERACOES_CRM.find(o => o.id === id)!
    const noCaminho = [...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1])
    const t = Date.now()
    const r = await executarOperacaoCrm(op, quem, { caminho: Object.fromEntries(noCaminho.map(n => [n, String(entrada[n])])), corpo: Object.fromEntries(Object.entries(entrada).filter(([k]) => !noCaminho.includes(k))) }, 'https://otto.test', { db }) as any // eslint-disable-line @typescript-eslint/no-explicit-any
    const ms = Date.now() - t
    tempos[`${id}${Object.keys(entrada).length ? ' ' + JSON.stringify(entrada).slice(0, 60) : ''}`] = ms
    assert(ms <= limite, `${id}: ${ms} ms (limite ${limite} ms)`)
    return r
  }
  try {
    const t0 = Date.now()
    await sql(`INSERT INTO crm.companies (workspace_id, name, industry) SELECT $1, 'Empresa ' || g, (ARRAY['Varejo','Serviços','Indústria'])[1 + g % 3] FROM generate_series(1, 2000) g`, [org])
    await sql(`INSERT INTO crm.tags (workspace_id, name) VALUES ($1, 'Lead quente'), ($1, 'Cliente')`, [org])
    await sql(`INSERT INTO crm.contacts (workspace_id, name, phone, email, company_id, source, lifecycle, score, owner, created_at)
      SELECT $1, 'Pessoa ' || g || CASE WHEN g % 1000 = 0 THEN ' Silva' ELSE '' END, '+55119' || lpad(((g * 7919) % 100000000)::text, 8, '0'),
        CASE WHEN g % 3 = 0 THEN 'p' || g || '@x.com' END, (SELECT id FROM crm.companies WHERE workspace_id = $1 ORDER BY id OFFSET g % 2000 LIMIT 1),
        (ARRAY['Instagram','Google','Indicação'])[1 + g % 3], (ARRAY['lead','oportunidade','cliente'])[1 + g % 3], g % 100, CASE WHEN g % 2 = 0 THEN $2 END, now() - make_interval(hours => g)
      FROM generate_series(1, 50000) g`, [org, quem.userId])
    await sql(`INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) SELECT $1, c.id, (SELECT id FROM crm.tags WHERE workspace_id = $1 AND name = 'Lead quente') FROM crm.contacts c WHERE c.workspace_id = $1 AND c.score > 90`, [org])
    const [p] = await sql(`INSERT INTO crm.pipelines (workspace_id, name) VALUES ($1, 'Vendas') RETURNING id`, [org])
    await sql(`INSERT INTO crm.pipeline_stages (workspace_id, pipeline_id, name, kind, position, probability) VALUES ($1, $2, 'Novo', 'aberto', 0, 10), ($1, $2, 'Proposta', 'aberto', 1, 50),
      ($1, $2, 'Ganho', 'ganho', 2, 100), ($1, $2, 'Perdido', 'perdido', 3, 0)`, [org, p.id])
    await sql(`INSERT INTO crm.deals (workspace_id, pipeline_id, stage_id, contact_id, company_id, title, value, expected_close, owner, position)
      SELECT $1, $2, (SELECT id FROM crm.pipeline_stages WHERE pipeline_id = $2 ORDER BY position OFFSET g % 4 LIMIT 1), c.id, c.company_id, 'Negócio ' || g, (g % 50) * 100, (now() + make_interval(days => g % 180))::date, c.owner, g
      FROM generate_series(1, 10000) g JOIN LATERAL (SELECT id, company_id, owner FROM crm.contacts WHERE workspace_id = $1 ORDER BY id OFFSET g * 5 LIMIT 1) c ON true`, [org, p.id])
    await sql(`INSERT INTO crm.tasks (workspace_id, kind, title, due_at, contact_id, deal_id, assignee, done_at)
      SELECT $1, (ARRAY['ligacao','reuniao','email','tarefa'])[1 + g % 4], 'Atividade ' || g, now() + make_interval(hours => g % 500 - 100), d.contact_id, d.id, $2, CASE WHEN g % 3 = 0 THEN now() END
      FROM generate_series(1, 20000) g JOIN LATERAL (SELECT id, contact_id FROM crm.deals WHERE workspace_id = $1 ORDER BY id OFFSET g % 10000 LIMIT 1) d ON true`, [org, quem.userId])
    await sql('ANALYZE crm.contacts; ANALYZE crm.deals; ANALYZE crm.tasks; ANALYZE crm.companies; ANALYZE crm.contact_tags')
    const carga = Date.now() - t0

    const lista = await rodar('contatos.listar', {})
    assert.equal(lista.total, 50000)
    assert((await rodar('contatos.listar', { busca: 'silva' })).total >= 50)
    await rodar('contatos.listar', { ordenar: 'pontuacao', ciclo: 'cliente', limite: 100 })
    await rodar('contatos.listar', { etiqueta: 'Lead quente', pagina: 3 })
    await rodar('contatos.listar', { ordenar: 'ultima_conversa' })
    const alguem = lista.contatos[0].id
    await rodar('contatos.ler', { id: alguem })
    await rodar('contatos.linha_do_tempo', { id: alguem })
    await rodar('contatos.duplicados', {})
    await rodar('empresas.listar', { ordenar: 'valor_aberto' })
    await rodar('negocios.listar', {})
    await rodar('negocios.listar', { situacao: 'todos', ordenar: 'valor', busca: 'Pessoa 1' })
    await rodar('negocios.previsao', { meses: 12 })
    await rodar('funis.listar')
    await rodar('atividades.listar', { situacao: 'atrasadas' })
    await rodar('atividades.listar', { situacao: 'todas', de: new Date().toISOString(), ate: new Date(Date.now() + 7 * 86400_000).toISOString() })
    await rodar('atendimento.resumo')
    await rodar('relatorio', {})
    await rodar('pontuacao.salvar', { regras: [{ nome: 'Quente', pontos: 30, regras: { condicoes: [{ campo: 'negocio', op: 'aberto' }] } }, { nome: 'E-mail', pontos: 5, regras: { condicoes: [{ campo: 'email', op: 'preenchido' }] } }] }, LIMITE * 2.5) // grava a pontuação dos 50 mil contatos
    for (const [k, v] of Object.entries(tempos)) console.log(`  ${String(v).padStart(5)} ms  ${k}`)
    console.log(JSON.stringify({ status: 'passed', contatos: 50000, negocios: 10000, atividades: 20000, limite_ms: LIMITE, carga_ms: carga, mais_lenta_ms: Math.max(...Object.values(tempos)) }))
  } finally {
    for (const t of ['tasks', 'deals', 'pipelines', 'contacts', 'companies', 'tags', 'score_rules', 'settings']) await sql(`DELETE FROM crm.${t} WHERE workspace_id = $1`, [org])
    await sql('DELETE FROM shared.usuarios_empresas WHERE empresa_id = $1', [e]); await sql('DELETE FROM shared.empresas WHERE id = $1', [e]); await sql('DELETE FROM shared.usuarios WHERE id = $1', [u])
    await pool.end()
  }
}
main().catch(error => { console.error(error); process.exit(1) })
