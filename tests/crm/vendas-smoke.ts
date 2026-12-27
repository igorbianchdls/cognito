// CRM, pacote de vendas, num Postgres de verdade: lista de contatos com filtros e ações em massa, visões, negócios
// parados e próxima atividade, regras automáticas, lembretes, formulário de captura, visibilidade por responsável,
// metas e relatório de vendas.   INBOX_TEST_DB_URL=postgres://… pnpm crm:vendas-smoke
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { phoneVariants } from '../../src/products/crm/server/atendimento/ingest'
import { valoresDaVenda } from '../../src/products/crm/server/integracoes/erp'

process.env.INBOX_CREDENTIAL_KEY = randomBytes(32).toString('base64')
const checks: string[] = []
const check = async (name: string, fn: () => Promise<void> | void) => { await fn(); checks.push(name); console.log('PASS', name) }

async function pure() {
  await check('regras puras: nono dígito do celular e venda no formato do ERP (tipo_documento, item_id, desconto em reais)', () => {
    assert.deepEqual(phoneVariants('+5511988887777'), ['+5511988887777', '+551188887777'])
    assert.deepEqual(phoneVariants('+551188887777'), ['+551188887777', '+5511988887777'])
    assert.deepEqual(phoneVariants('+551133334444'), ['+551133334444'], 'fixo não ganha 9')
    assert.deepEqual(phoneVariants('+351912345678'), ['+351912345678'])
    assert.deepEqual(valoresDaVenda({ cliente_id: 7, tipo: 'orcamento', observacoes: 'x', itens: [{ produto_id: 31, quantidade: 2, valor_unitario: 1000, desconto_percentual: 10 }, { servico_id: 5, quantidade: 1, valor_unitario: 200 }] }, '2026-12-01'),
      { cliente_id: 7, tipo_documento: 'orcamento', data_venda: '2026-12-01', observacoes: 'x', itens: [
        { tipo: 'produto', item_id: 31, quantidade: 2, valor_unitario: 1000, desconto: 200 }, { tipo: 'servico', item_id: 5, quantidade: 1, valor_unitario: 200, desconto: 0 }] })
  })
}

async function database(url: string) {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const { OPERACOES_CRM } = await import('../../src/products/crm/server/api/operacoes')
  const { executarOperacaoCrm } = await import('../../src/products/crm/server/api/apiV1')
  const { rodarRegrasVendas } = await import('../../src/products/crm/server/vendas/regrasVendas')
  const { enviarLembretes } = await import('../../src/products/crm/server/vendas/lembretes')
  const { avisarNoSino, lerAvisos, listarAvisos } = await import('../../src/products/crm/server/core/sino')
  const { receberEnvio, lerFormulario } = await import('../../src/products/crm/server/vendas/formularios')
  const { ingest } = await import('../../src/products/crm/server/atendimento/ingest')
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  const db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []): Promise<any[]> => (await pool.query(q, p)).rows // eslint-disable-line @typescript-eslint/no-explicit-any
  const tag = randomBytes(4).toString('hex'), org = 'org_v_' + tag
  const dona = { userId: 'u_v_dona_' + tag, orgId: org }, vend = { userId: 'u_v_vend_' + tag, orgId: org }, vend2 = { userId: 'u_v_vend2_' + tag, orgId: org }
  const ids: number[] = []
  const e = 5e9 + Math.floor(Math.random() * 1e9); await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [e, org]); ids.push(e)
  for (const [u, role] of [[dona.userId, 'owner'], [vend.userId, 'member'], [vend2.userId, 'member']]) {
    const id = 5e9 + Math.floor(Math.random() * 1e9); await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [id, u]); ids.push(id)
    await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, $3, 'active')`, [id, e, role])
  }
  // Negócio sem mexer há N dias (sem o gatilho que atualiza updated_at).
  const envelhecer = async (deal: string, dias: number) => {
    const c = await pool.connect()
    try { await c.query('BEGIN'); await c.query("SET LOCAL session_replication_role = replica"); await c.query(`UPDATE crm.deals SET updated_at = now() - make_interval(days => $2) WHERE id = $1`, [deal, dias]); await c.query('COMMIT') } finally { c.release() }
  }
  type Quem = typeof dona
  const rodar = async (quem: Quem, id: string, entrada: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const op = OPERACOES_CRM.find(o => o.id === id)!
    const noCaminho = [...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1])
    return executarOperacaoCrm(op, quem, { caminho: Object.fromEntries(noCaminho.map(n => [n, String(entrada[n])])), corpo: Object.fromEntries(Object.entries(entrada).filter(([k]) => !noCaminho.includes(k))) }, 'https://otto.test', { db, ...extra }) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const falha = (quem: Quem, id: string, entrada: Record<string, unknown>, re: RegExp) => assert.rejects(rodar(quem, id, entrada), (err: Error) => { assert.match(err.message, re); return true })

  try {
    await check('lista de contatos: filtros por segmento, campo e canal; ações em massa por ids e por filtro; visões salvas', async () => {
      const f = await rodar(dona, 'contatos.importar', { contatos: Array.from({ length: 12 }, (_, i) => ({ nome: `Lead ${i}`, email: `lead${i}@x.com`, origem: i < 4 ? 'Google' : 'Instagram', campos: { cidade: i % 2 ? 'Campinas' : 'Santos' } })) })
      assert.equal(f.criados, 12)
      assert.equal((await rodar(dona, 'contatos.listar', { campo: 'cidade', campo_valor: 'campinas' })).total, 6)
      await sql(`INSERT INTO crm.segments (workspace_id, name, rules) VALUES ($1, 'Do Google', '{"condicoes":[{"campo":"origem","op":"igual","valor":"Google"}]}')`, [org])
      const [sg] = await sql(`SELECT id FROM crm.segments WHERE workspace_id = $1`, [org])
      assert.equal((await rodar(dona, 'contatos.listar', { segmento_id: sg.id })).total, 4)
      const alguns = (await rodar(dona, 'contatos.listar', { limite: 3, ordenar: 'nome' })).contatos.map((c: { id: string }) => c.id)
      assert.equal((await rodar(dona, 'contatos.massa', { ids: alguns, acao: 'etiquetar', valor: 'VIP' })).contatos, 3)
      assert.equal((await rodar(dona, 'contatos.listar', { etiqueta: 'vip' })).total, 3)
      assert.equal((await rodar(dona, 'contatos.massa', { filtro: { segmento_id: sg.id }, acao: 'fase', valor: 'oportunidade' })).contatos, 4)
      assert.equal((await rodar(dona, 'contatos.listar', { ciclo: 'oportunidade' })).total, 4)
      await rodar(dona, 'contatos.massa', { filtro: { campo: 'cidade', campo_valor: 'Santos' }, acao: 'atribuir', valor: vend.userId })
      assert.equal((await rodar(dona, 'contatos.listar', { responsavel: vend.userId })).total, 6)
      await falha(dona, 'contatos.massa', { ids: alguns, acao: 'fase', valor: 'rei' }, /Fase/)
      const v = await rodar(vend, 'visoes.salvar', { entidade: 'contatos', nome: 'Meus de Santos', filtros: { responsavel: 'eu', campo: 'cidade', campo_valor: 'Santos' } })
      await rodar(dona, 'visoes.salvar', { entidade: 'contatos', nome: 'Equipe: Google', filtros: { segmento_id: sg.id }, compartilhada: true })
      assert.deepEqual((await rodar(vend, 'visoes.listar', { entidade: 'contatos' })).visoes.map((x: { nome: string }) => x.nome), ['Equipe: Google', 'Meus de Santos'])
      assert.deepEqual((await rodar(vend2, 'visoes.listar', {})).visoes.map((x: { nome: string }) => x.nome), ['Equipe: Google'], 'a visão pessoal de outro não aparece')
      await falha(vend2, 'visoes.excluir', { id: v.visao_id }, /não encontrad/)
      const apagar = (await rodar(dona, 'contatos.listar', { busca: 'Lead 11' })).contatos.map((c: { id: string }) => c.id)
      await rodar(dona, 'contatos.massa', { ids: apagar, acao: 'excluir' })
      assert.equal((await rodar(dona, 'contatos.listar', {})).total, 11)
    })

    await check('WhatsApp sem o nono dígito cai no contato que já existe com o celular completo', async () => {
      await rodar(dona, 'contatos.criar', { nome: 'Rita Celular', telefone: '11 98888-1234' })
      const [ch] = await sql(`INSERT INTO crm.channels (workspace_id, kind, name, external_id, status) VALUES ($1, 'whatsapp', 'WA', $2, 'conectado') RETURNING id`, [org, 'PN-' + tag])
      await ingest([{ type: 'message', channelKind: 'whatsapp', channelId: 'PN-' + tag, contactId: '551188881234', contactName: 'Rita', messageId: 'wamid.' + tag, at: new Date(), direction: 'entrada', kind: 'texto', text: 'Oi' }], { service: db.service })
      const [k] = await sql(`SELECT count(*)::int AS n FROM crm.contacts WHERE workspace_id = $1 AND name LIKE 'Rita%'`, [org])
      assert.equal(k.n, 1)
      assert.equal((await sql('SELECT count(*)::int AS n FROM crm.conversations WHERE channel_id = $1', [ch.id]))[0].n, 1)
    })

    let funil = '', proposta = ''
    await check('funil: próxima atividade no negócio, parado depois dos dias do funil, posição no quadro', async () => {
      const fu = await rodar(dona, 'funis.criar', { nome: 'Vendas', etapas: [{ nome: 'Novo', probabilidade: 10 }, { nome: 'Proposta', probabilidade: 50 }, { nome: 'Ganho', tipo: 'ganho' }, { nome: 'Perdido', tipo: 'perdido' }] })
      funil = fu.funil_id
      proposta = (await rodar(dona, 'funis.listar')).funis[0].etapas[1].id
      await rodar(dona, 'funis.alterar', { id: funil, dias_parado: 7 })
      const [c] = (await rodar(dona, 'contatos.listar', { busca: 'Lead 1', limite: 1 })).contatos
      const d1 = await rodar(dona, 'negocios.criar', { titulo: 'Plano Pro', contato_id: c.id, valor: 1000, responsavel: vend.userId })
      const d2 = await rodar(dona, 'negocios.criar', { titulo: 'Plano Básico', valor: 300, responsavel: 'ninguem' })
      await rodar(dona, 'atividades.criar', { tipo: 'ligacao', titulo: 'Ligar', negocio_id: d1.negocio_id, inicio: new Date(Date.now() - 3600_000).toISOString(), responsavel: vend.userId })
      await envelhecer(d2.negocio_id, 10)
      const l = (await rodar(dona, 'negocios.listar', { ordenar: 'posicao' })).negocios
      const n1 = l.find((n: { id: string }) => n.id === d1.negocio_id), n2 = l.find((n: { id: string }) => n.id === d2.negocio_id)
      assert.deepEqual([n1.proxima_atividade.titulo, n1.proxima_atividade.atrasada, n1.parado_ha_dias], ['Ligar', true, undefined])
      assert.equal(n2.parado_ha_dias, 10)
      assert.deepEqual((await rodar(dona, 'negocios.listar', { parados: true })).negocios.map((n: { id: string }) => n.id), [d2.negocio_id])
      assert.deepEqual((await rodar(dona, 'negocios.listar', { sem_proxima_atividade: true })).negocios.map((n: { id: string }) => n.id), [d2.negocio_id])
      await rodar(dona, 'negocios.alterar', { id: d2.negocio_id, posicao: -5 })
      assert.equal((await rodar(dona, 'negocios.listar', { ordenar: 'posicao' })).negocios[0].id, d2.negocio_id)
    })

    await check('regras de vendas: entrou em Proposta → ligação em 2 dias para o dono; ganho → etiqueta; parado → troca o responsável; uma vez só e não retroativa', async () => {
      const [velho] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND title = 'Plano Pro'`, [org])
      await rodar(dona, 'negocios.alterar', { id: velho.id, etapa: 'Proposta' })
      await sql(`UPDATE crm.deal_events SET at = now() - interval '1 minute' WHERE deal_id = $1`, [velho.id])
      await rodar(dona, 'regras.salvar', { nome: 'Proposta → ligar', gatilho: 'entrou_etapa', etapa_id: proposta, acoes: [{ tipo: 'criar_atividade', atividade: 'ligacao', titulo: 'Retomar proposta com {{primeiro_nome}}', em_dias: 2 }] })
      await rodar(dona, 'regras.salvar', { nome: 'Ganho → cliente', gatilho: 'ganho', funil_id: funil, acoes: [{ tipo: 'etiquetar', etiqueta: 'Cliente' }] })
      await rodar(dona, 'regras.salvar', { nome: 'Parado → gerente', gatilho: 'parado', dias: 5, acoes: [{ tipo: 'atribuir', pessoa: vend2.userId }] })
      await falha(dona, 'regras.salvar', { nome: 'x', gatilho: 'entrou_etapa', acoes: [{ tipo: 'etiquetar', etiqueta: 'a' }] }, /etapa/)
      await rodarRegrasVendas(db.service)
      assert.equal((await sql(`SELECT count(*)::int AS n FROM crm.tasks WHERE deal_id = $1 AND title LIKE 'Retomar%'`, [velho.id]))[0].n, 0, 'evento antes da regra não dispara')
      const [c2] = (await rodar(dona, 'contatos.listar', { busca: 'Lead 2', limite: 1 })).contatos
      const novo = await rodar(dona, 'negocios.criar', { titulo: 'Plano Empresa', contato_id: c2.id, valor: 5000, responsavel: vend.userId })
      await rodar(dona, 'negocios.alterar', { id: novo.negocio_id, etapa: 'Proposta' })
      await rodarRegrasVendas(db.service); await rodarRegrasVendas(db.service)
      const tarefas = await sql(`SELECT title, assignee, kind, (due_at::date - now()::date) AS dias FROM crm.tasks WHERE deal_id = $1`, [novo.negocio_id])
      assert.deepEqual(tarefas.map(t => [t.title, t.assignee, t.kind, t.dias]), [[`Retomar proposta com ${'Lead'}`, vend.userId, 'ligacao', 2]], 'uma vez, para o dono, em 2 dias')
      await rodar(dona, 'negocios.alterar', { id: novo.negocio_id, etapa: 'Ganho' })
      await rodarRegrasVendas(db.service)
      assert.deepEqual((await rodar(dona, 'contatos.ler', { id: c2.id })).etiquetas, ['Cliente'])
      const [parado] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND title = 'Plano Básico'`, [org])
      await envelhecer(parado.id, 10) // mexer na posição antes contou como atividade
      await rodarRegrasVendas(db.service)
      assert.equal((await sql('SELECT owner FROM crm.deals WHERE id = $1', [parado.id]))[0].owner, vend2.userId)
      const lista = (await rodar(dona, 'regras.listar')).regras
      assert.deepEqual(lista.map((r: { execucoes: number }) => r.execucoes), [1, 1, 1])
    })

    await check('lembretes: aviso antes da atividade (uma vez) e resumo do dia a partir das 8 h', async () => {
      const t = await rodar(dona, 'atividades.criar', { tipo: 'reuniao', titulo: 'Demo', inicio: new Date(Date.now() + 10 * 60000).toISOString(), responsavel: vend.userId })
      await rodar(dona, 'atividades.criar', { tipo: 'tarefa', titulo: 'Mais tarde', inicio: new Date(Date.now() + 3 * 3600_000).toISOString(), responsavel: vend.userId })
      const r1 = await enviarLembretes({ service: db.service, ses: null })
      assert(r1.avisos >= 1)
      assert((await sql('SELECT reminded_at FROM crm.tasks WHERE id = $1', [t.atividade_id]))[0].reminded_at, 'marcada como avisada')
      assert.equal((await sql(`SELECT reminded_at FROM crm.tasks WHERE workspace_id = $1 AND title = 'Mais tarde'`, [org]))[0].reminded_at, null, 'a de daqui a 3 h ainda não')
      const r2 = await enviarLembretes({ service: db.service, ses: null })
      assert.equal(r2.avisos, 0, 'não repete')
      // 9 h de Brasília do dia de hoje em Brasília (às 21 h já é o dia seguinte em UTC)
      const noveDaManha = new Date(Date.now() - 3 * 3600_000); noveDaManha.setUTCHours(12, 0, 0, 0)
      await enviarLembretes({ service: db.service, ses: null, agora: noveDaManha })
      assert.equal((await sql('SELECT count(*)::int AS n FROM crm_private.digests WHERE workspace_id = $1 AND user_id = $2', [org, vend.userId]))[0].n, 1)
      const r3 = await enviarLembretes({ service: db.service, ses: null, agora: noveDaManha })
      assert.equal(r3.resumos, 0, 'um resumo por dia')
      await rodar(dona, 'preferencias.salvar', { lembrete_minutos: 0, resumo_diario: false })
      assert.deepEqual([(await rodar(dona, 'preferencias.ler')).lembrete_minutos, (await rodar(dona, 'preferencias.ler')).resumo_diario], [0, false])
    })

    await check('sino: cada pessoa vê e marca só os seus avisos, na empresa aberta; só o servidor grava', async () => {
      const meus = await listarAvisos(vend, db)
      assert(meus.avisos.some(a => a.texto.includes('Demo') && a.link === '/crm/atividades'), 'o lembrete chegou ao sino')
      assert(meus.avisos.some(a => a.texto.startsWith('Hoje:')), 'o resumo do dia também')
      assert.equal(meus.nao_lidos, meus.avisos.length)
      assert.equal((await listarAvisos(vend2, db)).avisos.length, 0, 'colega não vê')
      assert.equal((await listarAvisos({ ...vend, orgId: 'org_de_fora' }, db)).avisos.length, 0, 'em outra empresa não aparece')
      const aviso = { ws: org, user: vend.userId, texto: 'Canal parado', link: '/atendimento/canais', chave: `crm-teste:${tag}` }
      assert.deepEqual([await avisarNoSino(db.service, aviso), await avisarNoSino(db.service, aviso)], [true, false], 'a mesma chave avisa uma vez')
      const [um] = (await listarAvisos(vend, db)).avisos
      await lerAvisos(vend2, { ids: [um.id] }, db); await lerAvisos(vend2, { todos: true }, db)
      assert.equal((await listarAvisos(vend, db)).nao_lidos, meus.nao_lidos + 1, 'colega não marca')
      await lerAvisos(vend, { ids: [um.id] }, db)
      assert.equal((await listarAvisos(vend, db)).nao_lidos, meus.nao_lidos)
      await lerAvisos(vend, { todos: true }, db)
      assert.equal((await listarAvisos(vend, db)).nao_lidos, 0)
      for (const ruim of [{}, { ids: [] }, { ids: ['x'] }]) await assert.rejects(lerAvisos(vend, ruim, db), /quais avisos/)
      // Direto no banco, como o navegador: nem ler o do colega, nem gravar, nem mudar o texto.
      assert.equal((await db.asPerson(vend2, q => q('SELECT 1 FROM crm.notifications'))).length, 0)
      await assert.rejects(db.asPerson(vend, q => q(`INSERT INTO crm.notifications (workspace_id, user_id, text, link, key) VALUES ($1, $2, 'x', '/', 'k')`, [org, vend.userId])), /permission denied/)
      await assert.rejects(db.asPerson(vend, q => q(`UPDATE crm.notifications SET text = 'x'`)), /permission denied/)
      await sql('DELETE FROM crm.notifications WHERE workspace_id = $1', [org])
    })

    await check('formulário de captura: cria contato com UTM, etiqueta e negócio; o mesmo e-mail atualiza; isca de robô e campos obrigatórios', async () => {
      const f = await rodar(dona, 'formularios.salvar', { nome: 'Site', titulo: 'Fale com a gente', funil_id: funil, etiqueta: 'Site', mensagem_sucesso: 'Valeu!' })
      const token = f.link.split('/f/')[1]
      assert.equal((await lerFormulario(db.service, token))!.name, 'Site')
      const r = await receberEnvio(db.service, token, { nome: 'Bruna', email: 'BRUNA@x.com', telefone: '21 97777-6666', mensagem: 'Quero um orçamento', utm_source: 'google', utm_campaign: 'natal' })
      assert.equal(r.mensagem, 'Valeu!')
      const k = await rodar(dona, 'contatos.ler', { id: r.contato_id })
      assert.deepEqual([k.email, k.origem, k.etiquetas, k.campos_chaves.utm_campaign, k.campos_chaves.mensagem, k.negocios.length], ['bruna@x.com', 'Formulário: Site · google', ['Site'], 'natal', 'Quero um orçamento', 1])
      const r2 = await receberEnvio(db.service, token, { nome: 'Bruna S.', email: 'bruna@x.com' })
      assert.equal(r2.contato_id, r.contato_id, 'mesmo e-mail, mesmo contato')
      assert.equal(r2.negocio_id, r.negocio_id, 'e o mesmo negócio aberto')
      const antes = (await rodar(dona, 'contatos.listar', {})).total
      await receberEnvio(db.service, token, { nome: 'Robô', email: 'bot@x.com', site: 'http://spam' })
      assert.equal((await rodar(dona, 'contatos.listar', {})).total, antes, 'isca: nada gravado')
      await assert.rejects(receberEnvio(db.service, token, { nome: 'Sem e-mail' }), /Preencha: E-mail/)
      await assert.rejects(receberEnvio(db.service, 'f'.repeat(32), { email: 'a@b.com' }), /não encontrado/)
      assert.equal((await rodar(dona, 'formularios.listar')).formularios[0].envios, 2)
    })

    await check('visibilidade "proprios": vendedor vê só os seus negócios e atividades (e os sem responsável); a dona vê tudo; só dono muda', async () => {
      await falha(vend, 'preferencias.salvar', { visibilidade: 'proprios' }, /donos e administradores/)
      const antes = (await rodar(vend, 'negocios.listar', { situacao: 'todos' })).total
      await rodar(dona, 'preferencias.salvar', { visibilidade: 'proprios' })
      const meus = (await rodar(vend, 'negocios.listar', { situacao: 'todos' })).negocios
      assert(meus.length < antes)
      assert(meus.every((n: { responsavel_id?: string }) => !n.responsavel_id || n.responsavel_id === vend.userId))
      assert.equal((await rodar(dona, 'negocios.listar', { situacao: 'todos' })).total, antes)
      const [doOutro] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND owner = $2`, [org, vend2.userId])
      await falha(vend, 'negocios.ler', { id: doOutro.id }, /não encontrad/)
      await falha(vend, 'negocios.alterar', { id: doOutro.id, titulo: 'x' }, /não encontrad/)
      assert((await rodar(vend, 'atividades.listar', { situacao: 'todas', responsavel: vend2.userId })).atividades.length === 0)
      assert.equal((await rodar(vend, 'preferencias.ler')).voce_ve_tudo, false)
      await rodar(dona, 'preferencias.salvar', { visibilidade: 'todos' })
    })

    await check('metas e relatório de vendas: realizado do mês, conversão por etapa, taxa de ganho, ciclo e vendedores', async () => {
      const mes = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
      await rodar(dona, 'metas.salvar', { mes, empresa: 10000, vendedores: [{ responsavel_id: vend.userId, meta: 4000 }] })
      const m = await rodar(dona, 'metas.listar', { mes })
      assert.deepEqual([m.empresa.meta, m.empresa.realizado, m.empresa.percentual], [10000, 5000, 50])
      const v = m.vendedores.find((x: { responsavel_id: string }) => x.responsavel_id === vend.userId)
      assert.deepEqual([v.meta, v.realizado, v.percentual], [4000, 5000, 125])
      // Painel do vendedor (crm_painel_vendedor): o mês da pessoa no CRM e o do ERP pela ponte, como a própria pessoa.
      const pedidos: unknown[] = []
      const erp = { criarCliente: async () => ({ id: 1 }), lerCliente: async () => null, criarVenda: async () => ({ id: 1 }),
        painelVendedor: async (p: Quem, q: unknown) => { pedidos.push([p.userId, q]); return { painel: { vendido: 1234 }, equipe: [] } } }
      const painel = await rodar(vend, 'vendas.painel_vendedor', { mes }, { erp })
      assert.deepEqual([painel.crm.responsavel_id, painel.crm.meta, painel.crm.valor_ganho, painel.crm.percentual, painel.crm.falta], [vend.userId, 4000, 5000, 125, 0])
      assert.equal(painel.erp.painel.vendido, 1234); assert.deepEqual(pedidos, [[vend.userId, { mes, vendedor_id: undefined }]]); assert.match(painel.link, /\/crm\/painel-vendedor$/)
      const semErp = await rodar(vend, 'vendas.painel_vendedor', { mes }, { erp: { ...erp, painelVendedor: async () => { throw new Error('ERP: sem acesso') } } })
      assert.equal(semErp.erp, null); assert.match(semErp.aviso_erp, /sem acesso/)
      assert.equal((await rodar(dona, 'vendas.painel_vendedor', { mes, responsavel: vend.userId }, { erp })).crm.valor_ganho, 5000)
      const rel = await rodar(dona, 'relatorio.vendas', { funil: 'Vendas' })
      assert.deepEqual([rel.resumo.negocios_criados, rel.resumo.ganhos, rel.resumo.valor_ganho], [4, 1, 5000])
      assert.deepEqual(rel.conversao_por_etapa.map((x: { etapa: string; chegaram: number }) => [x.etapa, x.chegaram]), [['Novo', 4], ['Proposta', 2], ['Ganho', 1]])
      assert.equal(rel.vendedores.find((x: { responsavel_id: string }) => x.responsavel_id === vend.userId).ganhos, 1)
      await rodar(dona, 'metas.salvar', { mes, empresa: null })
      assert.equal((await rodar(dona, 'metas.listar', { mes })).empresa.meta, undefined)
    })
  } finally {
    for (const t of ['deal_rules', 'forms', 'goals', 'views', 'tasks', 'deals', 'pipelines', 'segments', 'channels', 'contacts', 'tags', 'settings', 'companies'])
      await sql(`DELETE FROM crm.${t} WHERE workspace_id = $1`, [org])
    await sql('DELETE FROM crm_private.digests WHERE workspace_id = $1', [org])
    await sql('DELETE FROM shared.usuarios_empresas WHERE empresa_id = ANY($1) OR usuario_id = ANY($1)', [ids])
    await sql('DELETE FROM shared.empresas WHERE id = ANY($1)', [ids]); await sql('DELETE FROM shared.usuarios WHERE id = ANY($1)', [ids])
    await pool.end()
  }
}

async function main() {
  await pure()
  const url = process.env.INBOX_TEST_DB_URL
  if (url) await database(url)
  console.log(JSON.stringify({ status: 'passed', checks: checks.length, database: url ? 'tested' : 'skipped (INBOX_TEST_DB_URL)' }))
}
main().catch(error => { console.error(error); process.exit(1) })
