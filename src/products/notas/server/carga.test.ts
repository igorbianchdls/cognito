// Volume nas Notas: 50 mil páginas (Equipe e Particulares de outras pessoas) e uma base com 5 mil itens, lidas como a
// pessoa (com as regras de acesso, que agora conferem a empresa e a pessoa uma vez por consulta). Cada operação da API
// precisa responder no limite, e o Particular de outra pessoa continua invisível. Uso: npm run produtos:integracao.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'

const url = process.env.NOTAS_TEST_DB_URL
process.env.SUPABASE_DB_URL = url
const LIMITE_MS = Number(process.env.NOTAS_CARGA_LIMITE_MS ?? 2000)

describe('Notas com volume (50 mil páginas)', { skip: !url }, () => {
  let db: typeof import('./db'), ops: typeof import('./operacoes'), paginas: typeof import('./paginas')
  const ana = { userId: 'ana', orgId: 'org_c' }
  let base = '', algumaPagina = ''

  before(async () => {
    db = await import('./db'); ops = await import('./operacoes'); paginas = await import('./paginas')
    // Uma empresa só para o teste (org_c), com a Ana como dona.
    await db.consultaDoServidor(`INSERT INTO shared.empresas (clerk_organization_id) SELECT 'org_c' WHERE NOT EXISTS (SELECT 1 FROM shared.empresas WHERE clerk_organization_id = 'org_c')`, [])
    await db.consultaDoServidor(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role) SELECT 1, id, 'owner' FROM shared.empresas WHERE clerk_organization_id = 'org_c'
      AND NOT EXISTS (SELECT 1 FROM shared.usuarios_empresas ue JOIN shared.empresas e ON e.id = ue.empresa_id WHERE e.clerk_organization_id = 'org_c')`, [])
    await db.consultaDoServidor(`INSERT INTO notas.paginas (workspace_id, espaco, titulo, posicao, conteudo, conteudo_texto, created_by)
      SELECT 'org_c', CASE WHEN g % 5 = 0 THEN 'particular' ELSE 'equipe' END::notas.espaco, 'Página ' || g || CASE WHEN g % 997 = 0 THEN ' relatório trimestral' ELSE '' END, g,
        '[]'::jsonb, 'texto da página ' || g || ' sobre vendas e marketing', CASE WHEN g % 5 = 0 THEN 'outra_pessoa' ELSE 'ana' END
      FROM generate_series(1, 50000) g`, [])
    const b = await ops.operacaoNotas.get('bases.criar')!.executar({ ctx: ana, e: { titulo: 'Base grande', espaco: 'equipe', modelo: 'tarefas', visao: 'tabela', propriedades: [] }, origem: 'http://x' }) as { base: { id: string } }
    base = b.base.id
    const [{ esquema }] = await db.consultaDoServidor<{ esquema: { id: string; nome: string; opcoes?: { id: string; nome: string }[] }[] }>('SELECT esquema FROM notas.paginas WHERE id = $1', [base])
    const status = esquema.find(p => p.nome === 'Status')!
    await db.consultaDoServidor(`INSERT INTO notas.paginas (workspace_id, espaco, parent_id, base_id, titulo, posicao, propriedades, created_by)
      SELECT 'org_c', 'equipe', $1, $1, 'Tarefa ' || g, g, jsonb_build_object($2::text, ($3::text[])[1 + g % array_length($3::text[], 1)]), 'ana' FROM generate_series(1, 5000) g`,
    [base, status.id, status.opcoes!.map(o => o.id)])
    await db.consultaDoServidor('ANALYZE notas.paginas', [])
    algumaPagina = (await db.consultaDoServidor<{ id: string }>(`SELECT id FROM notas.paginas WHERE workspace_id = 'org_c' AND titulo = 'Página 1'`, []))[0].id
  })
  after(async () => {
    await db.consultaDoServidor(`DELETE FROM notas.paginas WHERE workspace_id = 'org_c'`, [])
    await db.encerrarConexoes()
  })

  const medir = async (nome: string, f: () => Promise<unknown>) => {
    const t = Date.now(); const r = await f(); const ms = Date.now() - t
    if (process.env.NOTAS_CARGA_TEMPOS) console.log(`  ${nome}: ${ms} ms`)
    assert.ok(ms <= LIMITE_MS, `${nome}: ${ms} ms (limite ${LIMITE_MS} ms)`)
    return r
  }
  const rodar = (id: string, e: Record<string, unknown>) => ops.operacaoNotas.get(id)!.executar({ ctx: ana, e: ops.operacaoNotas.get(id)!.entrada().parse(e), origem: 'http://x' })

  test('regras de acesso: contagem como a pessoa é rápida e o Particular de outra pessoa não aparece', async () => {
    const n = await medir('contagem com as regras', () => db.comoPessoa(ana, async c => (await c.query(`SELECT count(*)::int AS n FROM notas.paginas WHERE workspace_id = 'org_c' AND base_id IS NULL`)).rows[0].n))
    assert.equal(n, 40001, 'só as 40 mil da Equipe (+ a base); as 10 mil particulares de outra pessoa ficam de fora')
  })
  test('árvore, busca, ler, criar, acrescentar e consultar base no limite', async () => {
    await medir('árvore', () => rodar('arvore', {}))
    const busca = await medir('busca', () => rodar('busca', { q: 'relatório trimestral' })) as { resultados: unknown[] }
    assert.ok(busca.resultados.length > 0)
    await medir('ler página', () => rodar('paginas.ler', { id: algumaPagina }))
    const nova = await medir('criar página com Markdown', () => rodar('paginas.criar', { titulo: 'Nova', conteudo: '# Título\n\n- a\n- b', espaco: 'equipe' })) as { pagina: { id: string } }
    await medir('acrescentar', () => rodar('paginas.acrescentar', { id: nova.pagina.id, conteudo: 'mais texto' }))
    const q = await medir('consultar base de 5 mil itens com filtro e ordem', () => rodar('bases.consultar', { id: base, filtros: [{ propriedade: 'Status', valor: 'Em andamento' }], ordenacao: [{ propriedade: 'Título', direcao: 'desc' }], agrupar_por: 'Status' })) as { total: number }
    assert.ok(q.total > 0 && q.total < 5000)
    await medir('recentes e favoritos', () => rodar('recentes', {}))
    void paginas
  })
})
