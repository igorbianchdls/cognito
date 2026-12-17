// Cenários do ERP que o api-http-smoke ainda não cobria: ordem de serviço do começo ao fim, orçamento até a venda,
// contratos gerando as cobranças do mês e o isolamento entre empresas em todas as tabelas do ERP.
// Rodam dentro do tests/erp/api-http-smoke.mjs (mesmo banco em memória, rotas reais e sessão de teste), depois dos
// outros cenários, para o isolamento conferir tabelas já cheias.
export async function fluxosComerciais({ check, call, db, assert }) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const versaoOS = async id => Number((await q('SELECT versao FROM erp.ordens_servico WHERE id=$1', [id]))[0].versao)
  const versaoVenda = async id => Number((await q('SELECT versao FROM erp.vendas WHERE id=$1', [id]))[0].versao)
  const hoje = (await q("SELECT erp.hoje()::text AS d"))[0]?.d ?? new Date().toISOString().slice(0, 10)

  await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente) VALUES(951,1,'Cliente OS',true);
    INSERT INTO erp.servicos(id,empresa_id,nome,preco) VALUES(951,1,'Manutenção',150);
    INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo) VALUES(951,1,'Peça OS','OS-P',80,30,false,true);`)

  await check('Ordem de serviço: aprova, executa e conclui; versão antiga e ação fora de ordem são recusadas; com peças e serviços gera um orçamento de cada tipo e depois uma venda de cada, sem duplicar', async () => {
    const criada = await call('/api/erp/ordens-servico', { method: 'POST', headers: { 'Idempotency-Key': 'os-fluxo-1' }, body: {
      cliente_id: '951', data_inicio: hoje, previsao_entrega: hoje, equipamento: 'Notebook', problema_informado: 'Não liga',
      itens: [{ tipo: 'servico', item_id: '951', descricao: 'Diagnóstico e reparo', quantidade: 1, valor_unitario: 150 },
        { tipo: 'produto', item_id: '951', descricao: 'Fonte nova', quantidade: 2, valor_unitario: 80, desconto: 10 }] } })
    assert.equal(criada.status, 201, JSON.stringify(criada.data))
    const id = Number(criada.data.record.id)
    const [os] = await q('SELECT status,total::text FROM erp.ordens_servico WHERE id=$1', [id])
    assert.deepEqual(os, { status: 'rascunho', total: '300.00' }, '150 + 2 × 80 − 10')
    const repetida = await call('/api/erp/ordens-servico', { method: 'POST', headers: { 'Idempotency-Key': 'os-fluxo-1' }, body: {
      cliente_id: '951', data_inicio: hoje, previsao_entrega: hoje, equipamento: 'Notebook', problema_informado: 'Não liga',
      itens: [{ tipo: 'servico', item_id: '951', descricao: 'Diagnóstico e reparo', quantidade: 1, valor_unitario: 150 },
        { tipo: 'produto', item_id: '951', descricao: 'Fonte nova', quantidade: 2, valor_unitario: 80, desconto: 10 }] } })
    assert.equal(String(repetida.data?.record?.id ?? ''), String(id), 'mesma chave devolve a mesma ordem')

    const acao = async (action, versao) => call(`/api/erp/ordens-servico/${id}/acao`, { method: 'POST', body: { action, expectedVersion: versao ?? await versaoOS(id) } })
    const foraDeOrdem = await acao('concluir')
    assert.equal(foraDeOrdem.status, 409, 'rascunho não pode ser concluída direto')
    const antiga = await versaoOS(id)
    assert.equal((await acao('aprovar')).status, 200)
    const comVersaoAntiga = await acao('iniciar', antiga)
    assert.equal(comVersaoAntiga.status, 409, 'versão antiga é recusada')
    assert.equal((await acao('iniciar')).status, 200)

    const orcamento = await acao('gerar_orcamento')
    assert.equal(orcamento.status, 200, JSON.stringify(orcamento.data))
    // VD-26: a OS mista gera um orçamento de serviços (150) e um de produtos (2 × 80 − 10 = 150).
    const [orc] = await q("SELECT o.orcamento_id::text AS id, v.tipo_documento, v.tipo_item, v.total::text FROM erp.ordens_servico o JOIN erp.vendas v ON v.id=o.orcamento_id WHERE o.id=$1", [id])
    assert.deepEqual([orc.tipo_documento, orc.tipo_item, orc.total], ['orcamento', 'servico', '150.00'])
    const [orcProdutos] = await q("SELECT o.orcamento_produtos_id::text AS id, v.tipo_documento, v.tipo_item, v.total::text FROM erp.ordens_servico o JOIN erp.vendas v ON v.id=o.orcamento_produtos_id WHERE o.id=$1", [id])
    assert.deepEqual([orcProdutos.tipo_documento, orcProdutos.tipo_item, orcProdutos.total], ['orcamento', 'produto', '150.00'])
    assert.equal((await acao('gerar_orcamento')).status, 200)
    assert.equal(Number((await q("SELECT count(*)::int n FROM erp.vendas WHERE tipo_documento='orcamento' AND cliente_id=951 AND id IN (SELECT orcamento_id FROM erp.ordens_servico WHERE id=$1 UNION SELECT orcamento_produtos_id FROM erp.ordens_servico WHERE id=$1)", [id]))[0].n), 2, 'repetir não cria outro orçamento')

    assert.equal((await acao('concluir')).status, 200)
    const venda = await acao('gerar_venda')
    assert.equal(venda.status, 200, JSON.stringify(venda.data))
    const [final] = await q(`SELECT o.status, v.tipo_documento, v.venda_origem_id::text AS origem, v.total::text,
        (SELECT count(*)::int FROM erp.vendas_itens i WHERE i.venda_id=v.id AND i.excluido_em IS NULL) AS itens,
        (SELECT situacao FROM erp.vendas WHERE id=o.orcamento_id) AS situacao_orcamento
      FROM erp.ordens_servico o JOIN erp.vendas v ON v.id=o.venda_id WHERE o.id=$1`, [id])
    assert.deepEqual(final, { status: 'concluida', tipo_documento: 'venda', origem: orc.id, total: '150.00', itens: 1, situacao_orcamento: 'convertido' },
      'a venda de serviços sai do orçamento de serviços da OS')
    const [produtos] = await q(`SELECT v.tipo_item, v.venda_origem_id::text AS origem, v.total::text,
        (SELECT count(*)::int FROM erp.vendas_itens i WHERE i.venda_id=v.id AND i.excluido_em IS NULL) AS itens
      FROM erp.ordens_servico o JOIN erp.vendas v ON v.id=o.venda_produtos_id WHERE o.id=$1`, [id])
    assert.deepEqual(produtos, { tipo_item: 'produto', origem: orcProdutos.id, total: '150.00', itens: 1 }, 'e a de produtos, do orçamento de produtos')
    assert.equal((await acao('cancelar')).status, 409, 'concluída não é cancelada')
    const eventos = (await q('SELECT evento FROM erp.ordens_servico_eventos WHERE ordem_servico_id=$1 ORDER BY id', [id])).map(e => e.evento)
    for (const e of ['aprovar', 'iniciar', 'gerou_orcamento', 'concluir', 'gerou_venda']) assert.ok(eventos.includes(e), `histórico tem ${e}`)
    return { total: '300.00', eventos: eventos.length }
  })

  await check('Orçamento: enviar, recusar com motivo e não converter; outro aprovado vira venda com os mesmos itens e parcelas, e converter de novo devolve a mesma venda', async () => {
    const novo = async chave => {
      const r = await call('/api/erp/vendas', { method: 'POST', headers: { 'Idempotency-Key': chave }, body: { values: {
        tipo_documento: 'orcamento', cliente_id: 951, data_venda: hoje, categoria_id: 102, conta_financeira_id: 101,
        itens: [{ tipo: 'servico', item_id: 951, quantidade: 2, valor_unitario: 150 }],
        parcelas: [{ data_vencimento: hoje, valor: 100 }, { data_vencimento: hoje, valor: 200 }] } } })
      assert.equal(r.status, 201, JSON.stringify(r.data))
      return Number(r.data.record?.id ?? r.data.id)
    }
    const acao = async (id, action, motivo) => call(`/api/erp/orcamentos/${id}/acao`, { method: 'POST', body: { action, expectedVersion: await versaoVenda(id), ...(motivo ? { motivo } : {}) } })
    const converter = async id => call(`/api/erp/orcamentos/${id}/converter`, { method: 'POST', body: { expectedVersion: await versaoVenda(id) } })

    const recusado = await novo('orc-fluxo-recusado')
    assert.equal((await acao(recusado, 'enviar')).status, 200)
    assert.equal((await acao(recusado, 'recusar', 'Achou caro')).status, 200)
    assert.deepEqual((await q('SELECT situacao, motivo_recusa FROM erp.vendas WHERE id=$1', [recusado]))[0], { situacao: 'recusado', motivo_recusa: 'Achou caro' })
    assert.equal((await converter(recusado)).status, 409, 'recusado não vira venda')
    assert.equal((await acao(recusado, 'aprovar')).status, 409, 'recusado não volta a ser aprovado')

    const aprovado = await novo('orc-fluxo-aprovado')
    assert.equal((await acao(aprovado, 'enviar')).status, 200)
    assert.equal((await acao(aprovado, 'aprovar')).status, 200)
    assert.equal((await acao(aprovado, 'enviar')).status, 409, 'aprovado não volta para enviado')
    const convertido = await converter(aprovado)
    assert.equal(convertido.status, 200, JSON.stringify(convertido.data))
    const [venda] = await q(`SELECT v.id::text, v.total::text, v.status,
        (SELECT string_agg(i.quantidade::float8::text || 'x' || i.valor_unitario::float8::text, ',') FROM erp.vendas_itens i WHERE i.venda_id=v.id AND i.excluido_em IS NULL) AS itens,
        (SELECT string_agg(p.valor::text, ',' ORDER BY p.numero_parcela) FROM erp.vendas_recebimentos_previstos p WHERE p.venda_id=v.id AND p.excluido_em IS NULL) AS parcelas
      FROM erp.vendas v WHERE v.venda_origem_id=$1 AND v.tipo_documento='venda'`, [aprovado])
    assert.equal(venda.total, '300.00'); assert.equal(venda.itens, '2x150'); assert.equal(venda.parcelas, '100.00,200.00')
    assert.equal((await q('SELECT situacao FROM erp.vendas WHERE id=$1', [aprovado]))[0].situacao, 'convertido')
    const deNovo = await call(`/api/erp/orcamentos/${aprovado}/converter`, { method: 'POST', body: { expectedVersion: await versaoVenda(aprovado) } })
    assert.ok([200, 409].includes(deNovo.status), 'converter de novo não cria outra venda')
    assert.equal(Number((await q("SELECT count(*)::int n FROM erp.vendas WHERE venda_origem_id=$1 AND tipo_documento='venda'", [aprovado]))[0].n), 1)
    return { venda: venda.id }
  })

  await check('Contrato mensal: processar gera uma venda por mês até a data, com o valor do contrato; processar de novo não duplica; pausado não gera', async () => {
    const [a, m] = hoje.split('-').map(Number)
    const inicio = `${m <= 2 ? a - 1 : a}-${String(((m + 9) % 12) + 1).padStart(2, '0')}-01` // dois meses antes do mês atual
    const criado = await call('/api/erp/operacoes/contratos', { method: 'POST', headers: { 'Idempotency-Key': 'contrato-fluxo-1' }, body: { values: {
      cliente_id: 951, numero: 'CT-FLUXO', descricao: 'Suporte mensal', servico_id: 951, quantidade: 2, valor_unitario: 150,
      data_inicio: inicio, periodicidade: 'mensal', dia_vencimento: 10 } } })
    assert.equal(criado.status, 201, JSON.stringify(criado.data))
    const contrato = Number((await q("SELECT id FROM erp.contratos_vendas WHERE empresa_id=1 AND numero='CT-FLUXO'"))[0].id)
    const processar = async () => call('/api/erp/contratos/processar', { method: 'POST', body: { ate: hoje } })
    const primeiro = await processar()
    assert.equal(primeiro.status, 200, JSON.stringify(primeiro.data))
    const vendas = await q(`SELECT g.competencia::text, v.total::text, v.cliente_id::text FROM erp.contratos_vendas_geracoes g JOIN erp.vendas v ON v.id=g.venda_id
      WHERE g.contrato_id=$1 ORDER BY g.competencia`, [contrato])
    assert.equal(vendas.length, 3, `um ciclo por mês desde ${inicio}: ${JSON.stringify(vendas)}`)
    assert.ok(vendas.every(v => v.total === '300.00' && v.cliente_id === '951'), '2 × R$ 150 para o cliente do contrato')
    assert.equal(new Set(vendas.map(v => v.competencia)).size, 3, 'competências diferentes')
    const segundo = await processar()
    assert.equal(segundo.status, 200); assert.equal(segundo.data.total, 0, 'nada novo para gerar')
    assert.equal(Number((await q('SELECT count(*)::int n FROM erp.contratos_vendas_geracoes WHERE contrato_id=$1', [contrato]))[0].n), 3)
    const versao = Number((await q('SELECT versao FROM erp.contratos_vendas WHERE id=$1', [contrato]))[0].versao)
    const suspenso = await call(`/api/erp/contratos/${contrato}`, { method: 'PATCH', body: { action: 'suspender', expectedVersion: versao, motivo: 'Cliente pediu pausa' } })
    assert.equal(suspenso.status, 200, JSON.stringify(suspenso.data))
    assert.equal((await q('SELECT status FROM erp.contratos_vendas WHERE id=$1', [contrato]))[0].status, 'pausado')
    const futuro = await call('/api/erp/contratos/processar', { method: 'POST', body: { ate: `${a + 1}-12-31` } })
    assert.equal(futuro.status, 200)
    assert.equal(Number((await q('SELECT count(*)::int n FROM erp.contratos_vendas_geracoes WHERE contrato_id=$1', [contrato]))[0].n), 3, 'pausado não gera mais')
    return { ciclos: vendas.length }
  })

  await check('Isolamento no ERP: toda tabela com empresa_id que o servidor lê tem RLS ligado, e a empresa B não vê nenhuma linha da empresa A', async () => {
    const tabelas = await q(`SELECT n.nspname AS s, c.relname AS t, c.relrowsecurity AS rls,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid=c.oid) AS regras, has_table_privilege('erp_runtime', c.oid, 'SELECT') AS le
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('erp','shared') AND c.relkind='r'
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='empresa_id' AND NOT a.attisdropped) ORDER BY 1,2`)
    assert.ok(tabelas.length > 50, `${tabelas.length} tabelas`)
    // RLS ligado sem nenhuma regra fecha a tabela toda (ex.: erp.numeracoes, só usada por erp.proximo_numero): não é vazamento.
    const abertas = tabelas.filter(t => t.le && !t.rls).map(t => `${t.s}.${t.t}`)
    assert.deepEqual(abertas, [], 'tabelas lidas pelo servidor sem regra de acesso')
    const vistas = []; let conferidas = 0
    for (const t of tabelas.filter(x => x.le)) {
      const daA = Number((await q(`SELECT count(*)::int n FROM ${t.s}."${t.t}" WHERE empresa_id=1`))[0].n)
      if (!daA) continue
      conferidas++
      await db.exec('BEGIN')
      try {
        await db.query("SELECT set_config('app.erp_empresa_id','2',true), set_config('app.erp_tenant_id','2',true), set_config('app.erp_user_id','1',true)")
        await db.exec('SET LOCAL ROLE erp_runtime')
        const n = Number((await q(`SELECT count(*)::int n FROM ${t.s}."${t.t}" WHERE empresa_id=1`))[0].n)
        if (n) vistas.push(`${t.s}.${t.t}: ${n}`)
      } finally { await db.exec('ROLLBACK') }
    }
    assert.deepEqual(vistas, [], 'linhas da empresa A visíveis para a empresa B')
    assert.ok(conferidas >= 30, `só ${conferidas} tabelas com dados da empresa A para conferir`)
    return { tabelas: tabelas.length, conferidas }
  })
}
