// CRM completo (operações da API v1, do conector e das telas novas) num Postgres de verdade com as migrações do CRM.
//   INBOX_TEST_DB_URL=postgres://postgres:pg@localhost/otto_test pnpm crm:api-smoke
// Sem o banco, só as regras puras rodam. A Meta, o ERP e os endereços dos webhooks são falsos.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import pg from 'pg'
import { juntarCampos, valorDoCampo, chaveDe, type DefCampo } from '../../src/products/crm/shared/campos'
import { acharOperacaoCrm, especificacaoCrm, OPERACOES as OPERACOES_CRM } from '../../src/products/plataforma/server/apiV1'
import { assinar } from '../../src/products/crm/server/integracoes/webhooksSaida'

process.env.INBOX_CREDENTIAL_KEY = randomBytes(32).toString('base64')
const checks: string[] = []
const check = async (name: string, fn: () => Promise<void> | void) => { await fn(); checks.push(name); console.log('PASS', name) }

async function pure() {
  await check('campos personalizados: cada tipo conferido e normalizado; obrigatório e opção recusados com mensagem', () => {
    const def = (type: DefCampo['type'], options: string[] = []): DefCampo => ({ id: 'x', entity: 'contato', key: 'k', label: 'Campo', type, options, required: false, position: 0 })
    assert.equal(valorDoCampo(def('numero'), '1.234,5'), 1234.5)
    assert.equal(valorDoCampo(def('moeda'), 10.456), 10.46)
    assert.equal(valorDoCampo(def('data'), '2026-02-03'), '2026-02-03')
    assert.throws(() => valorDoCampo(def('data'), '03/02/2026'), /AAAA-MM-DD/)
    assert.equal(valorDoCampo(def('opcao', ['Ouro', 'Prata']), 'ouro'), 'Ouro')
    assert.throws(() => valorDoCampo(def('opcao', ['Ouro']), 'Bronze'), /opções/)
    assert.deepEqual(valorDoCampo(def('multipla', ['A', 'B', 'C']), 'a, c'), ['A', 'C'])
    assert.equal(valorDoCampo(def('sim_nao'), 'não'), false)
    assert.equal(valorDoCampo(def('telefone'), '(11) 98888-7777'), '+5511988887777')
    assert.throws(() => valorDoCampo(def('url'), 'site.com'), /https/)
    const defs = [{ ...def('texto'), key: 'cidade', label: 'Cidade' }, { ...def('data'), key: 'aniversario', label: 'Aniversário', required: true }]
    assert.deepEqual(juntarCampos(defs, { velho: 1 }, { Cidade: 'Campinas', aniversario: '1990-05-02', velho: null }), { cidade: 'Campinas', aniversario: '1990-05-02' })
    assert.throws(() => juntarCampos(defs, {}, { cidade: 'X' }, { criando: true }), /Aniversário é obrigatório/)
    assert.throws(() => juntarCampos(defs, {}, { 'Campo Novo!': 'x', aniversario: '2000-01-01' }), /não existe/)
    assert.equal(chaveDe('Data de aniversário'), 'data_de_aniversario')
  })
  await check('API: cada operação tem caminho único, esquema documentado e aparece na especificação; rotas fixas ganham das com id', () => {
    const vistos = new Set<string>()
    for (const op of OPERACOES_CRM) { const k = `${op.metodo} ${op.caminho}`; assert(!vistos.has(k), `repetida: ${k}`); vistos.add(k) }
    const spec = especificacaoCrm() as { paths: Record<string, Record<string, { operationId: string }>> }
    assert.equal(Object.values(spec.paths).flatMap(p => Object.values(p)).length, OPERACOES_CRM.length)
    const r = acharOperacaoCrm('GET', '/contatos/duplicados'); assert(r && r !== 'metodo' && r.op.id === 'contatos.duplicados')
    const r2 = acharOperacaoCrm('GET', '/negocios/previsao'); assert(r2 && r2 !== 'metodo' && r2.op.id === 'negocios.previsao')
    const r3 = acharOperacaoCrm('PATCH', '/negocios/123e4567-e89b-12d3-a456-426614174000'); assert(r3 && r3 !== 'metodo' && r3.op.id === 'negocios.alterar')
    assert.equal(acharOperacaoCrm('DELETE', '/resumo'), 'metodo')
    assert.equal(acharOperacaoCrm('GET', '/nada'), null)
    const ferramentas = OPERACOES_CRM.filter(o => o.ferramenta).map(o => o.ferramenta!)
    assert.equal(new Set(ferramentas).size, ferramentas.length, 'nomes de ferramenta únicos')
    assert(ferramentas.every(f => /^(crm|anuncios)_[a-z_]+$/.test(f) && f.length <= 64))
  })
}

async function database(url: string) {
  const { makeDb } = await import('../../src/products/crm/server/core/db')
  const { createTestChannel, simulateCustomer } = await import('../../src/products/crm/server/atendimento/actions')
  const { executarOperacaoCrm } = await import('../../src/products/crm/server/api/apiV1')
  const { entregarFila } = await import('../../src/products/crm/server/integracoes/webhooksSaida')
  const { pontuarPendentes } = await import('../../src/products/crm/server/contatos/pontuacao')
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  const db = makeDb(() => pool)
  const sql = async (q: string, p: unknown[] = []): Promise<any[]> => (await pool.query(q, p)).rows // eslint-disable-line @typescript-eslint/no-explicit-any
  const tag = randomBytes(4).toString('hex')
  const org = 'org_api_' + tag, other = 'org_api2_' + tag
  const dona = { userId: 'u_api_dona_' + tag, orgId: org }, leitora = { userId: 'u_api_ver_' + tag, orgId: org }, estranha = { userId: 'u_api_out_' + tag, orgId: other }
  const ids: number[] = []
  const seed = async (user: string, o: string, role: string) => {
    const e = 7e9 + Math.floor(Math.random() * 1e9), u = 7e9 + Math.floor(Math.random() * 1e9)
    const [known] = await sql('SELECT id FROM shared.empresas WHERE clerk_organization_id = $1', [o])
    const empresa = known?.id ?? e
    if (!known) { await sql('INSERT INTO shared.empresas (id, clerk_organization_id) VALUES ($1, $2)', [empresa, o]); ids.push(empresa) }
    await sql('INSERT INTO shared.usuarios (id, clerk_user_id) VALUES ($1, $2)', [u, user]); ids.push(u)
    await sql(`INSERT INTO shared.usuarios_empresas (usuario_id, empresa_id, role, status) VALUES ($1, $2, $3, 'active')`, [u, empresa, role])
  }
  await seed(dona.userId, org, 'owner'); await seed(leitora.userId, org, 'viewer'); await seed(estranha.userId, other, 'owner')

  const entregas: { url: string; corpo: string; assinatura: string }[] = []
  const send = (async (u: string | URL | Request, init?: RequestInit) => {
    entregas.push({ url: String(u), corpo: String(init?.body ?? ''), assinatura: new Headers(init?.headers).get('x-otto-assinatura') ?? '' })
    return new Response('ok', { status: String(u).includes('falha') ? 500 : 200 })
  }) as typeof fetch
  const erpChamadas: string[] = []
  const erp = {
    criarCliente: async (_p: unknown, c: { documento: string }, chave: string) => { erpChamadas.push(`cliente:${c.documento}:${chave}`); return { id: 501 } },
    lerCliente: async (_p: unknown, id: number) => (id === 777 ? { id, nome: 'Cliente ERP' } : null),
    criarVenda: async (_p: unknown, v: { cliente_id: number; tipo: string; itens: unknown[] }, chave: string) => { erpChamadas.push(`venda:${v.tipo}:${v.cliente_id}:${v.itens.length}:${chave}`); return { id: 9001 } },
  }
  const deps = { db, send, erp }
  type Quem = typeof dona
  const rodar = async (quem: Quem, id: string, e: Record<string, unknown> = {}) => {
    const op = OPERACOES_CRM.find(o => o.id === id)!
    const noCaminho = [...op.caminho.matchAll(/\{(\w+)\}/g)].map(m => m[1])
    const caminho = Object.fromEntries(noCaminho.map(n => [n, String(e[n])]))
    const corpo = Object.fromEntries(Object.entries(e).filter(([k]) => !noCaminho.includes(k)))
    return executarOperacaoCrm(op, quem, { caminho, corpo }, 'https://otto.test', deps) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const falha = async (quem: Quem, id: string, e: Record<string, unknown>, re: RegExp) => {
    await assert.rejects(rodar(quem, id, e), (err: Error & { code?: string }) => { assert.match(`${err.message} ${(err as { code?: string }).code ?? ''}`, re); return true })
  }

  try {
    await check('empresas e contatos: criar com campos personalizados e etiquetas, duplicado avisado, filtros, ficha e regras de acesso', async () => {
      await rodar(dona, 'campos.salvar', { entidade: 'contato', nome: 'Plano', tipo: 'opcao', opcoes: ['Básico', 'Pro'] })
      await rodar(dona, 'campos.salvar', { entidade: 'empresa', nome: 'Faturamento', tipo: 'moeda' })
      const co = await rodar(dona, 'empresas.criar', { nome: 'Padaria Sol', cnpj_cpf: '12.345.678/0001-90', dominio: 'https://padariasol.com.br/', campos: { Faturamento: '120000' } })
      await falha(dona, 'empresas.criar', { nome: 'padaria sol' }, /Já existe/)
      const ana = await rodar(dona, 'contatos.criar', { nome: 'Ana Souza', telefone: '11 98888-7777', email: 'ANA@sol.com', empresa: 'Padaria Sol', cargo: 'Compras', campos: { Plano: 'pro' }, etiquetas: ['Lead quente'] })
      await falha(dona, 'contatos.criar', { nome: 'Ana S.', email: 'ana@sol.com' }, /Já existe Ana Souza/)
      await falha(dona, 'contatos.criar', { nome: 'Beto', campos: { Plano: 'Ouro' } }, /escolha uma das opções/)
      const ficha = await rodar(dona, 'contatos.ler', { id: ana.contato_id })
      assert.equal(ficha.empresa, 'Padaria Sol'); assert.equal(ficha.empresa_id, co.empresa_id); assert.deepEqual(ficha.campos, { Plano: 'Pro' }); assert.deepEqual(ficha.etiquetas, ['Lead quente'])
      assert.equal(ficha.telefone, '+5511988887777'); assert.equal(ficha.email, 'ana@sol.com'); assert.equal(ficha.responsavel_id, dona.userId)
      const lista = await rodar(dona, 'contatos.listar', { empresa_id: co.empresa_id })
      assert.equal(lista.total, 1)
      assert.equal((await rodar(dona, 'contatos.listar', { busca: '98888' })).total, 1)
      const emp = await rodar(dona, 'empresas.ler', { id: co.empresa_id })
      assert.equal(emp.dominio, 'padariasol.com.br'); assert.equal(emp.cnpj_cpf, '12345678000190'); assert.deepEqual(emp.campos, { Faturamento: 120000 }); assert.equal(emp.pessoas.length, 1)
      await rodar(dona, 'contatos.alterar', { id: ana.contato_id, ciclo: 'oportunidade', campos: { Plano: null }, tirar_etiquetas: ['Lead quente'] })
      const f2 = await rodar(dona, 'contatos.ler', { id: ana.contato_id })
      assert.equal(f2.ciclo, 'oportunidade'); assert.deepEqual(f2.campos, {}); assert.equal(f2.etiquetas, undefined)
      await falha(leitora, 'contatos.criar', { nome: 'X' }, /só pode visualizar/)
      assert.equal((await rodar(leitora, 'contatos.listar', {})).total, 1, 'quem só vê, vê')
      assert.equal((await rodar(estranha, 'contatos.listar', {})).total, 0, 'outra empresa não vê')
      await falha(estranha, 'contatos.ler', { id: ana.contato_id }, /não encontrado/)
      // Uma empresa de outra empresa do Otto não entra num contato daqui.
      const alheia = await rodar(estranha, 'empresas.criar', { nome: 'Alheia' })
      await falha(dona, 'contatos.alterar', { id: ana.contato_id, empresa_id: alheia.empresa_id }, /não encontrad/)
      await assert.rejects(db.asPerson(dona, q => q('UPDATE crm.contacts SET company_id = $2 WHERE id = $1', [ana.contato_id, alheia.empresa_id])), /row-level security/)
    })

    await check('importar e mesclar: quem existe é atualizado; a mesma pessoa no WhatsApp e no Instagram vira uma só, com conversas, etiquetas e negócios', async () => {
      const imp = await rodar(dona, 'contatos.importar', { contatos: [{ nome: 'Ana Souza', email: 'ana@sol.com', cargo: 'Gerente' }, { nome: 'Caio Lima', telefone: '21977776666', empresa: 'Mercado Lua', etiquetas: ['Importado'] }, { nome: 'Ruim', telefone: '12' }] })
      assert.deepEqual([imp.criados, imp.atualizados, imp.erros.length], [1, 1, 1])
      assert.match(imp.erros[0].erro, /Telefone inválido/)
      const canal = await createTestChannel(dona, 'Teste API', { db })
      await simulateCustomer(dona, canal.id, { nome: 'Bia Rocha', texto: 'Oi, quero orçamento' }, { db })
      await simulateCustomer(dona, canal.id, { nome: 'Beatriz Rocha', texto: 'Sou eu de novo, pelo outro número' }, { db })
      const [b1] = await sql(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Bia Rocha'`, [org])
      const [b2] = await sql(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Beatriz Rocha'`, [org])
      await sql(`UPDATE crm.contacts SET email = 'bia@x.com' WHERE id = ANY($1)`, [[b1.id, b2.id]])
      const dups = await rodar(dona, 'contatos.duplicados', {})
      const g = dups.grupos.find((x: { motivo: string; valor: string }) => x.motivo === 'email' && x.valor === 'bia@x.com')
      assert.equal(g.contatos.length, 2)
      await rodar(dona, 'contatos.etiquetas', { id: b2.id, colocar: ['Importado'] })
      await rodar(dona, 'negocios.criar', { titulo: 'Orçamento Bia', contato_id: b2.id, valor: 300 }).catch(async () => {
        await rodar(dona, 'funis.criar', { nome: 'Vendas' })
        return rodar(dona, 'negocios.criar', { titulo: 'Orçamento Bia', contato_id: b2.id, valor: 300 })
      })
      const antes = Number((await sql('SELECT count(*) FROM crm.conversations WHERE contact_id = ANY($1)', [[b1.id, b2.id]]))[0].count)
      assert.equal(antes, 2, 'uma conversa para cada')
      await falha(leitora, 'contatos.mesclar', { id: b1.id, com: b2.id }, /só pode visualizar/)
      await rodar(dona, 'contatos.mesclar', { id: b1.id, com: b2.id })
      assert.equal((await sql('SELECT count(*) FROM crm.contacts WHERE id = $1', [b2.id]))[0].count, '0')
      const ficha = await rodar(dona, 'contatos.ler', { id: b1.id })
      assert.equal(ficha.conversas.length, 1, 'mesmo canal: as conversas viram uma')
      assert.equal(Number((await sql('SELECT count(*) FROM crm.messages m JOIN crm.conversations c ON c.id = m.conversation_id WHERE c.contact_id = $1', [b1.id]))[0].count) >= 2, true)
      assert.deepEqual(ficha.etiquetas, ['Importado']); assert.equal(ficha.negocios.length, 1)
      const tl = await rodar(dona, 'contatos.linha_do_tempo', { id: b1.id })
      const tipos = new Set(tl.eventos.map((e: { tipo: string }) => e.tipo))
      for (const t of ['mensagem', 'negocio', 'contato']) assert(tipos.has(t), t)
      assert(tl.eventos.some((e: { titulo: string }) => e.titulo === 'Contato mesclado'))
      assert.equal((await rodar(dona, 'contatos.linha_do_tempo', { id: b1.id, tipos: ['mensagem'], limite: 1 })).eventos.length, 1)
    })

    await check('negócios: funil com probabilidades, produtos somam o valor, mover registra histórico, perda com motivo, previsão por mês e por responsável', async () => {
      const f = await rodar(dona, 'funis.criar', { nome: 'B2B', etapas: [{ nome: 'Contato', probabilidade: 20 }, { nome: 'Proposta', probabilidade: 60 }, { nome: 'Fechado', tipo: 'ganho' }, { nome: 'Perdido', tipo: 'perdido' }] })
      const [ana] = await sql(`SELECT id, company_id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Ana Souza'`, [org])
      const mes = new Date(Date.now() + 40 * 86400_000).toISOString().slice(0, 10)
      const d = await rodar(dona, 'negocios.criar', { titulo: 'Padaria: forno', funil: 'B2B', contato_id: ana.id, previsao: mes,
        itens: [{ nome: 'Forno', quantidade: 2, valor_unitario: 1000, desconto_percentual: 10, produto_erp_id: 31 }, { nome: 'Instalação', valor_unitario: 200, servico_erp_id: 7 }] })
      assert.equal(d.valor, 2000, '2 × 1000 − 10% + 200')
      const lido = await rodar(dona, 'negocios.ler', { id: d.negocio_id })
      assert.equal(lido.empresa, 'Padaria Sol', 'sem empresa, usa a do contato'); assert.equal(lido.itens.length, 2); assert.equal(lido.etapa, 'Contato'); assert.equal(lido.probabilidade, 20)
      await rodar(dona, 'negocios.alterar', { id: d.negocio_id, etapa: 'Proposta' })
      const prev = await rodar(dona, 'negocios.previsao', { funil: 'B2B', meses: 3 })
      const m = prev.meses.find((x: { mes: string }) => x.mes === mes.slice(0, 7))
      assert.deepEqual([m.negocios_abertos, m.valor, m.valor_ponderado], [1, 2000, 1200])
      assert.equal(prev.por_responsavel[0].valor_ponderado, 1200)
      const lista = await rodar(dona, 'negocios.listar', { funil: f.funil_id })
      assert.deepEqual([lista.total, lista.valor_total, lista.valor_ponderado], [1, 2000, 1200])
      await rodar(dona, 'motivos.salvar', { motivos: ['Preço', 'Concorrente', 'preço'] })
      assert.equal((await rodar(dona, 'motivos.listar')).motivos.length, 2)
      const d2 = await rodar(dona, 'negocios.criar', { titulo: 'Mercado: balança', funil: 'B2B', valor: 500 })
      await rodar(dona, 'negocios.alterar', { id: d2.negocio_id, etapa: 'Perdido', motivo_perda: 'Preço' })
      const l2 = await rodar(dona, 'negocios.ler', { id: d2.negocio_id })
      assert.equal(l2.situacao, 'perdido'); assert(l2.fechado_em); assert.deepEqual(l2.historico.map((h: { de?: string; para: string }) => [h.de ?? null, h.para]), [[null, 'Contato'], ['Contato', 'Perdido']])
      const rel = await rodar(dona, 'relatorio', {})
      assert.equal(rel.motivos_de_perda.find((x: { motivo: string }) => x.motivo === 'Preço').negocios, 1)
      await falha(dona, 'funis.alterar', { id: f.funil_id, etapas: [{ nome: 'Só uma' }, { nome: 'Fechado', tipo: 'ganho' }] }, /tem 1 negócio/)
      await falha(dona, 'negocios.criar', { titulo: 'X', funil: 'Não existe' }, /não existe/)
    })

    await check('distribuição: no funil com rodízio, negócios novos sem responsável vão para quem está disponível no time, um de cada vez', async () => {
      const [t] = await sql(`INSERT INTO crm.teams (workspace_id, name) VALUES ($1, 'Vendas') RETURNING id`, [org])
      await sql(`INSERT INTO crm.team_members (team_id, workspace_id, user_id, available) VALUES ($1, $2, 'u_v1', true), ($1, $2, 'u_v2', true), ($1, $2, 'u_v3', false)`, [t.id, org])
      const f = await rodar(dona, 'funis.criar', { nome: 'Inbound' })
      await falha(dona, 'funis.alterar', { id: f.funil_id, distribuicao: 'rodizio' }, /informe o time/)
      await rodar(dona, 'funis.alterar', { id: f.funil_id, distribuicao: 'rodizio', time_id: t.id })
      const donos = []
      for (let i = 0; i < 3; i++) donos.push((await rodar(dona, 'negocios.criar', { titulo: `Lead ${i}`, funil: 'Inbound' })).responsavel_id)
      assert.deepEqual([...new Set(donos.slice(0, 2))].sort(), ['u_v1', 'u_v2']); assert.equal(donos[2], donos[0], 'volta ao primeiro; indisponível fica de fora')
      assert.equal((await rodar(dona, 'negocios.criar', { titulo: 'Meu', funil: 'Inbound', responsavel: 'eu' })).responsavel_id, dona.userId)
    })

    await check('atividades: agendar ligação e reunião, agenda do período, atrasadas, concluir com resultado; fim antes do início recusado', async () => {
      const [ana] = await sql(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Ana Souza'`, [org])
      const amanha = new Date(Date.now() + 86400_000)
      const a1 = await rodar(dona, 'atividades.criar', { tipo: 'ligacao', titulo: 'Ligar para Ana', contato_id: ana.id, inicio: amanha.toISOString() })
      await rodar(dona, 'atividades.criar', { tipo: 'reuniao', titulo: 'Reunião', contato_id: ana.id, inicio: new Date(Date.now() - 3600_000).toISOString(), fim: new Date().toISOString(), local: 'https://meet.x' })
      await falha(dona, 'atividades.criar', { tipo: 'reuniao', titulo: 'Errada', inicio: amanha.toISOString(), fim: new Date().toISOString() }, /depois do início/)
      const ag = await rodar(dona, 'atividades.listar', { de: new Date(Date.now() - 7200_000).toISOString(), ate: new Date(Date.now() + 2 * 86400_000).toISOString() })
      assert.equal(ag.atividades.length, 2)
      assert.equal((await rodar(dona, 'atividades.listar', { situacao: 'atrasadas' })).atividades.length, 1)
      const feita = await rodar(dona, 'atividades.alterar', { id: a1.atividade_id, concluida: true, resultado: 'Pediu proposta' })
      assert(feita.concluida_em); assert.equal(feita.resultado, 'Pediu proposta')
      const resumo = await rodar(dona, 'atendimento.resumo')
      assert.equal(resumo.atividades.atrasadas, 1)
      const tl = await rodar(dona, 'contatos.linha_do_tempo', { id: ana.id, tipos: ['atividade'] })
      assert(tl.eventos.some((e: { detalhe?: string }) => e.detalhe?.includes('Pediu proposta')))
      await falha(estranha, 'atividades.alterar', { id: a1.atividade_id, concluida: false }, /não encontrad/)
    })

    await check('pontuação: regras com pontos (etiqueta, compra) somadas em cada contato; recalcula sozinha pelo relógio', async () => {
      const [caio] = await sql(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Caio Lima'`, [org])
      const [tg] = await sql(`SELECT id FROM crm.tags WHERE workspace_id = $1 AND name = 'Importado'`, [org])
      const r = await rodar(dona, 'pontuacao.salvar', { regras: [
        { nome: 'Importado', pontos: 30, regras: { modo: 'todas', condicoes: [{ campo: 'etiqueta', op: 'tem', valor: tg.id }] } },
        { nome: 'Tem telefone', pontos: 5, regras: { condicoes: [{ campo: 'telefone', op: 'preenchido' }] } },
        { nome: 'Sem e-mail', pontos: -10, regras: { condicoes: [{ campo: 'email', op: 'vazio' }] } }] })
      assert.equal(r.regras, 3)
      assert.equal((await sql('SELECT score FROM crm.contacts WHERE id = $1', [caio.id]))[0].score, 25)
      const top = await rodar(dona, 'contatos.listar', { ordenar: 'pontuacao', limite: 1 })
      assert.equal(top.contatos[0].pontuacao, 30, 'Bia: importada, com telefone e e-mail')
      await falha(dona, 'pontuacao.salvar', { regras: [{ nome: 'Ruim', pontos: 1, regras: { condicoes: [{ campo: 'nada', op: 'tem' }] } }] }, /Regra 1/)
      await sql(`UPDATE crm.contacts SET score = 0 WHERE workspace_id = $1`, [org]); await sql(`UPDATE crm.settings SET scored_at = now() - interval '2 hours' WHERE workspace_id = $1`, [org])
      await pontuarPendentes(db.service, 50)
      assert.equal((await sql('SELECT score FROM crm.contacts WHERE id = $1', [caio.id]))[0].score, 25)
    })

    await check('ERP: contato vira cliente (uma vez), empresa liga a cliente existente, negócio vira orçamento com os produtos (uma vez)', async () => {
      const [ana] = await sql(`SELECT id, company_id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Ana Souza'`, [org])
      await falha(dona, 'erp.contato', { id: ana.id }, /CPF\/CNPJ/)
      const c = await rodar(dona, 'erp.contato', { id: ana.id, cpf_cnpj: '123.456.789-09' })
      assert.equal(c.cliente_erp_id, 501)
      assert.equal((await rodar(dona, 'erp.contato', { id: ana.id, cpf_cnpj: '123.456.789-09' })).ja_ligado, true)
      await falha(dona, 'erp.empresa', { id: ana.company_id, cliente_erp_id: 12 }, /não encontrado no ERP/)
      assert.equal((await rodar(dona, 'erp.empresa', { id: ana.company_id, cliente_erp_id: 777 })).cliente_erp_id, 777)
      const [d] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND title = 'Padaria: forno'`, [org])
      const v = await rodar(dona, 'erp.negocio', { id: d.id, tipo: 'orcamento' })
      assert.equal(v.erp_id, 9001)
      assert.deepEqual(erpChamadas, [`cliente:12345678909:crm-contato-${ana.id}`, `venda:orcamento:777:2:crm-negocio-${d.id}-orcamento`], 'empresa do negócio tem precedência; chave evita duplicar no ERP')
      await falha(dona, 'erp.negocio', { id: d.id }, /já gerou/)
      assert.deepEqual((await rodar(dona, 'negocios.ler', { id: d.id })).erp, { tipo: 'orcamento', id: 9001 })
      const [sem] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND title = 'Mercado: balança'`, [org])
      await falha(dona, 'erp.negocio', { id: sem.id }, /Ligue a empresa ou o contato/)
    })

    await check('webhooks: eventos de contato, negócio e mensagem entram na fila de quem assina; entrega assinada; falha tenta de novo; segredo só ao criar', async () => {
      const w = await rodar(dona, 'webhooks.criar', { url: 'https://hooks.cliente.test/crm', eventos: ['contato.criado', 'negocio.ganho', 'mensagem.recebida'] })
      assert.match(w.segredo, /^whsec_/)
      await falha(dona, 'webhooks.criar', { url: 'http://inseguro.test', eventos: ['contato.criado'] }, /https/)
      const ruim = await rodar(dona, 'webhooks.criar', { url: 'https://falha.test/x', eventos: ['contato.criado'] })
      await rodar(dona, 'contatos.criar', { nome: 'Dani Webhook', email: 'dani@x.com' })
      const [d] = await sql(`SELECT id FROM crm.deals WHERE workspace_id = $1 AND title = 'Lead 0'`, [org])
      await rodar(dona, 'negocios.alterar', { id: d.id, etapa: 'Ganho' })
      await rodar(dona, 'contatos.alterar', { id: (await sql(`SELECT id FROM crm.contacts WHERE workspace_id = $1 AND name = 'Dani Webhook'`, [org]))[0].id, cargo: 'CEO' })
      const canal = (await sql(`SELECT id FROM crm.channels WHERE workspace_id = $1 LIMIT 1`, [org]))[0]
      await simulateCustomer(dona, canal.id, { nome: 'Bia Rocha', texto: 'Mais uma pergunta' }, { db })
      entregas.length = 0
      const r = await entregarFila(db.service, send)
      const meus = entregas.filter(e => e.url.includes('hooks.cliente'))
      assert.deepEqual(meus.map(e => JSON.parse(e.corpo).evento).sort(), ['contato.criado', 'mensagem.recebida', 'negocio.ganho'], 'contato.alterado não foi assinado')
      const ex = meus.find(e => JSON.parse(e.corpo).evento === 'negocio.ganho')!
      assert.equal(JSON.parse(ex.corpo).dados.etapa, 'Ganho')
      const t = /t=(\d+)/.exec(ex.assinatura)![1]
      assert.equal(ex.assinatura, `t=${t},v1=${createHmac('sha256', w.segredo).update(`${t}.${ex.corpo}`).digest('hex')}`)
      assert.equal(assinar(w.segredo, 'x', Number(t) * 1000), `t=${t},v1=${createHmac('sha256', w.segredo).update(`${t}.x`).digest('hex')}`)
      assert.equal(r.falhas, 1)
      const ent = await rodar(dona, 'webhooks.entregas', { id: ruim.id })
      assert.deepEqual([ent.entregas[0].situacao, ent.entregas[0].tentativas, ent.entregas[0].erro], ['pendente', 1, 'Respondeu 500.'])
      assert.equal((await rodar(dona, 'webhooks.listar')).webhooks.find((x: { id: string }) => x.id === w.id).segredo, undefined)
      const teste = await rodar(dona, 'webhooks.testar', { id: w.id })
      assert.equal(teste.entregue, true)
      await rodar(dona, 'webhooks.alterar', { id: ruim.id, ativo: false })
      entregas.length = 0; await rodar(dona, 'contatos.criar', { nome: 'Edu', email: 'edu@x.com' }); await entregarFila(db.service, send)
      assert(!entregas.some(e => e.url.includes('falha.test')), 'pausado não recebe')
      await falha(estranha, 'webhooks.entregas', { id: w.id }, /não encontrado/)
    })

    await check('conversas pelas operações: listar, ler, responder no canal de teste, nota, responsável, situação, número e prioridade', async () => {
      const lista = await rodar(dona, 'conversas.listar', { busca: 'bia' })
      const c = lista.conversas[0]
      assert.equal(c.pode_responder, true)
      const r = await rodar(dona, 'conversas.responder', { id: c.id, texto: 'Claro, já te mando!' })
      assert.equal(r.situacao, 'entregue')
      await rodar(dona, 'conversas.nota', { id: c.id, texto: 'Cliente antiga' })
      const u = await rodar(dona, 'conversas.atualizar', { id: c.id, responsavel: 'eu', situacao: 'encerrada', marcar_lida: true })
      assert.deepEqual([u.e_voce, u.situacao], [true, 'encerrada'])
      const lido = await rodar(dona, 'conversas.ler', { id: c.id })
      assert.equal(lido.mensagens.at(-1).texto, 'Claro, já te mando!'); assert.equal(lido.notas_internas[0].texto, 'Cliente antiga')
      await falha(leitora, 'conversas.responder', { id: c.id, texto: 'x' }, /visualizar/)
      assert(Number.isInteger(c.numero) && c.numero >= 1, 'a conversa tem número')
      assert.equal((await rodar(dona, 'conversas.listar', { situacao: 'todas', numero: c.numero })).conversas[0].id, c.id, 'acha pelo número')
      assert.equal(c.prioridade, undefined, 'prioridade "nenhuma" não aparece')
      assert.equal((await rodar(dona, 'conversas.atualizar', { id: c.id, prioridade: 'alta' })).prioridade, 'alta')
      const altas = await rodar(dona, 'conversas.listar', { situacao: 'todas', prioridade_minima: 'alta', ordem: 'prioridade' })
      assert.deepEqual(altas.conversas.map((x: { id: string; prioridade: string }) => [x.id, x.prioridade]), [[c.id, 'alta']])
      await falha(leitora, 'conversas.atualizar', { id: c.id, prioridade: 'baixa' }, /visualizar/)
    })
  } finally {
    for (const o of [org, other]) {
      for (const t of ['webhooks', 'flows', 'channels', 'deals', 'tasks', 'pipelines', 'teams', 'score_rules', 'lost_reasons', 'field_defs', 'contacts', 'companies', 'tags', 'settings', 'contact_merges'])
        await sql(`DELETE FROM crm.${t} WHERE workspace_id = $1`, [o])
    }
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
