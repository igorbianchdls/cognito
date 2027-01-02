// Cenários de negócio de ponta a ponta, pela API: cada passo confere os números exatos (valores, parcelas, estoque e
// saldo da conta). Rodam dentro do tests/erp/api-http-smoke.mjs (mesmo banco em memória, rotas reais, sessão de teste).
// Cada cenário cria os próprios cadastros (ids 2100+), para não depender da ordem dos outros testes.
export async function cenariosNegocio({ check, call, db, assert }) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const versaoVenda = async id => Number((await q('SELECT versao FROM erp.vendas WHERE id=$1', [id]))[0].versao)
  const acaoVenda = async (id, acao, extra) => call(`/api/erp/vendas/${id}/${acao}`, { method: 'POST', body: { values: { expectedVersion: await versaoVenda(id), ...extra } } })
  const entregarDepois = { entregarDepois: true }
  const estoque = async (produto, local = 101) => {
    const [r] = await q('SELECT quantidade_fisica::float8 AS fisica, quantidade_reservada::float8 AS reservada, custo_medio::float8 AS custo FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2', [produto, local])
    return r ?? { fisica: 0, reservada: 0, custo: 0 }
  }
  // Saldo da conta como o painel financeiro mostra (saldo inicial + recebido − pago).
  const saldoConta = async (conta, ate = '2026-10-31') => {
    const painel = await call(`/api/erp/dashboards/financeiro?from=${ate.slice(0, 8)}01&to=${ate}`)
    assert.equal(painel.status, 200, JSON.stringify(painel.data))
    const achado = JSON.stringify(painel.data).match(new RegExp(`\\{"id":"${conta}","label":"[^"]+","value":(-?[\\d.]+)`))
    assert.ok(achado, `conta ${conta} no painel`)
    return Number(achado[1])
  }
  const parcelasReceber = venda => q(`SELECT p.id, p.numero_parcela, p.valor::text, p.valor_pago::text, p.data_vencimento::text, p.status, c.status AS titulo
    FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.empresa_id = c.empresa_id AND p.conta_receber_id = c.id
    WHERE c.venda_id = $1 AND p.excluido_em IS NULL ORDER BY p.numero_parcela`, [venda])

  await check('Cenário 1 — venda à vista com desconto e frete: total, parcela única, entrega, recebimento e saldo da conta', async () => {
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente) VALUES(2101,1,'Cliente Cenário 1',true);
      INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo) VALUES(2101,1,'Produto Cenário 1','C1-P',50,20,true,false);
      INSERT INTO erp.servicos(id,empresa_id,nome,preco) VALUES(2101,1,'Instalação Cenário 1',100);
      INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,data_saldo_inicial) VALUES(2101,1,'Caixa Cenário 1','caixa',500,'2026-10-01');`)
    const entrada = await call('/api/erp/operacoes/movimentacoes', { method: 'POST', headers: { 'Idempotency-Key': 'c1-entrada' },
      body: { values: { local_estoque_id: 101, produto_id: 2101, tipo: 'entrada', quantidade: 10, custo_unitario: 20 } } })
    assert.equal(entrada.status, 201, JSON.stringify(entrada.data))
    assert.deepEqual(await estoque(2101), { fisica: 10, reservada: 0, custo: 20 })
    const saldoInicial = await saldoConta(2101)
    assert.equal(saldoInicial, 500, 'saldo inicial da conta')

    // 3 × R$ 50 − R$ 5 de desconto no item = 145; instalação R$ 100 → subtotal 245.
    // Desconto geral de 10% (24,50) e frete de R$ 15 → total 245 − 24,50 + 15 = 235,50.
    const valores = (parcelas) => ({ cliente_id: 2101, data_venda: '2026-10-20', categoria_id: 102, conta_financeira_id: 2101, local_estoque_id: 101,
      desconto: 10, tipo_desconto: 'percentual', frete: 15,
      itens: [{ tipo: 'produto', item_id: 2101, quantidade: 3, valor_unitario: 50, desconto: 5 }, { tipo: 'servico', item_id: 2101, quantidade: 1, valor_unitario: 100 }],
      parcelas })
    // Parcela que não fecha com o total é recusada (nada é gravado).
    const errada = await call('/api/erp/vendas', { method: 'POST', headers: { 'Idempotency-Key': 'c1-venda-errada' }, body: { values: valores([{ data_vencimento: '2026-10-20', valor: 235 }]) } })
    assert.equal(errada.status, 422, JSON.stringify(errada.data))
    assert.equal(Number((await q('SELECT count(*)::int n FROM erp.vendas WHERE empresa_id=1 AND cliente_id=2101'))[0].n), 0, 'venda recusada não fica gravada')

    const criada = await call('/api/erp/vendas', { method: 'POST', headers: { 'Idempotency-Key': 'c1-venda' }, body: { values: valores([{ data_vencimento: '2026-10-20', valor: 235.5 }]) } })
    assert.equal(criada.status, 201, JSON.stringify(criada.data))
    const id = Number(criada.data.record.id)
    const [venda] = await q('SELECT subtotal::text, desconto::text, tipo_desconto, frete::text, total::text, status FROM erp.vendas WHERE id=$1', [id])
    assert.deepEqual({ subtotal: venda.subtotal, frete: venda.frete, total: venda.total }, { subtotal: '245.00', frete: '15.00', total: '235.50' })
    const itens = await q('SELECT quantidade::float8 AS q, valor_unitario::float8 AS unit, desconto::float8 AS desc, total::text FROM erp.vendas_itens WHERE venda_id=$1 AND excluido_em IS NULL ORDER BY id', [id])
    assert.deepEqual(itens.map(i => i.total), ['145.00', '100.00'], 'total de cada item')
    assert.deepEqual(await parcelasReceber(id), [], 'rascunho ainda não gera conta a receber')

    // Confirmar com "Entregar depois": gera a conta a receber e reserva o estoque, sem tirar.
    const confirmada = await acaoVenda(id, 'confirmar', entregarDepois)
    assert.equal(confirmada.status, 200, JSON.stringify(confirmada.data))
    const [parcela] = await parcelasReceber(id)
    assert.deepEqual([parcela.numero_parcela, parcela.valor, parcela.data_vencimento, parcela.status], [1, '235.50', '2026-10-20', 'aberto'])
    assert.deepEqual(await estoque(2101), { fisica: 10, reservada: 3, custo: 20 })

    // Entregar: sai do estoque pelo custo médio e libera a reserva.
    const entregue = await acaoVenda(id, 'atender')
    assert.equal(entregue.status, 200, JSON.stringify(entregue.data))
    assert.deepEqual(await estoque(2101), { fisica: 7, reservada: 0, custo: 20 })
    const [saida] = await q("SELECT tipo, quantidade::float8 AS q, custo_unitario::float8 AS custo FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=2101 ORDER BY id DESC LIMIT 1")
    assert.deepEqual(saida, { tipo: 'saida', q: -3, custo: 20 }, 'só o produto sai do estoque; o serviço não')

    // Receber o valor inteiro na conta do caixa.
    const baixa = body => call(`/api/erp/contas-receber-parcelas/${parcela.id}/baixar`, { method: 'POST', headers: { 'Idempotency-Key': body.chave },
      body: { values: { valor: body.valor, conta_financeira_id: 2101, data_pagamento: '2026-10-20' } } })
    const recebido = await baixa({ chave: 'c1-baixa', valor: 235.5 })
    assert.equal(recebido.status, 200, JSON.stringify(recebido.data))
    const [paga] = await parcelasReceber(id)
    assert.deepEqual([paga.status, paga.valor_pago, paga.titulo], ['pago', '235.50', 'pago'])
    assert.equal(await saldoConta(2101), 735.5, '500 + 235,50 recebidos')

    // Repetir o mesmo pedido não recebe duas vezes; outro recebimento na parcela quitada é recusado.
    assert.equal((await baixa({ chave: 'c1-baixa', valor: 235.5 })).status, 200)
    const deNovo = await baixa({ chave: 'c1-baixa-2', valor: 10 })
    assert.ok([409, 422].includes(deNovo.status), `parcela quitada não recebe de novo: ${deNovo.status}`)
    assert.equal(await saldoConta(2101), 735.5, 'saldo não muda')
    assert.equal(Number((await q('SELECT count(*)::int n FROM erp.pagamentos WHERE empresa_id=1 AND conta_receber_parcela_id=$1 AND estornado_em IS NULL', [parcela.id]))[0].n), 1, 'um pagamento só')
    return { total: venda.total, estoque: 7, saldo: 735.5 }
  })

  // ---------------------------------------------------------------------------------------------------------------
  // Cenários 2 a 25: a mesma empresa ao longo de agosto de 2026 (competência e datas de pagamento), com cadastros
  // próprios. Movimentos de estoque usam o dia de hoje (regra do ERP); por isso o CMV é conferido no mês atual.
  // "esperado" acumula o que cada cenário lança, para o fechamento (24 e 25) conferir a soma de tudo.
  // ---------------------------------------------------------------------------------------------------------------
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const mesAtual = hoje.slice(0, 7)
  const fimMesAtual = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const post = (path, body, chave) => call(path, { method: 'POST', body, ...(chave ? { headers: { 'Idempotency-Key': chave } } : {}) })
  const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status}: ${JSON.stringify(r.data).slice(0, 400)}`); return r.data }
  const dinheiro = v => Math.round(Number(v) * 100) / 100
  await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_cliente,eh_fornecedor) VALUES(2201,1,'Cliente Cenários',true,true);
    INSERT INTO erp.entidades(id,empresa_id,nome,eh_fornecedor) VALUES(2202,1,'Fornecedor Cenários',true);
    INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor) VALUES(2203,1,'Vendedora Cenários',true);
    INSERT INTO erp.produtos(id,empresa_id,nome,sku,preco_venda,custo,controla_estoque,permite_estoque_negativo) VALUES(2201,1,'Produto Cenários','CEN-1',60,0,true,false),(2202,1,'Produto Cenários 2','CEN-2',25,0,true,false);
    INSERT INTO erp.servicos(id,empresa_id,nome,preco) VALUES(2201,1,'Consultoria Cenários',200);
    INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,data_saldo_inicial) VALUES(2201,1,'Banco Cenários','banco',1000,'2026-08-01'),(2202,1,'Caixa Cenários','caixa',0,'2026-08-01');
    INSERT INTO erp.locais_estoque(id,empresa_id,nome,codigo,padrao) VALUES(2201,1,'Depósito Cenários','DEP-CEN',false);
    INSERT INTO erp.centros_custo(id,empresa_id,nome,codigo) VALUES(2201,1,'Comercial Cenários','CC-COM'),(2202,1,'Administrativo Cenários','CC-ADM');`)
  const estrutura = ok(await call('/api/erp/catalogos/categorias?estrutura=1'))
  const grupo = codigo => estrutura.grupos.find(g => g.codigo === codigo).value
  const categoria = async (nome, tipo, codigo) => Number(ok(await post('/api/erp/categorias', { values: { nome, tipo, dre_grupo_id: grupo(codigo), status: 'ativo' } })).record.id)
  const cat = {
    receita: await categoria('Receita Cenários', 'receita', 1),
    adm: await categoria('Despesas administrativas Cenários', 'despesa', 5),
    comercial: await categoria('Despesas comerciais Cenários', 'despesa', 6),
    compras: await categoria('Compras Cenários', 'despesa', 3),
    taxas: await categoria('Taxas de cartão Cenários', 'despesa', 6),
  }
  const esperado = { receita: 0, saldo: { 2201: 1000, 2202: 0 } }
  const dre = async (inicio, fim) => ok(await call(`/api/erp/relatorios/dre?inicio=${inicio}&fim=${fim}`))
  const linhaDre = (relatorio, nome) => { for (const g of relatorio.grupos) { const c = g.categorias.find(x => x.nome === nome); if (c) return dinheiro(c.total) } return 0 }
  const cmvDoMes = async () => dinheiro((await dre(`${mesAtual}-01`, fimMesAtual)).grupos.find(g => g.codigo === 3).categorias.filter(c => c.nome.startsWith('CMV')).reduce((s, c) => s + c.total, 0))
  const fluxoAgosto = async () => ok(await call('/api/erp/relatorios/fluxo-de-caixa?from=2026-08-01&to=2026-08-31')).records.find(r => String(r.competencia).startsWith('2026-08')) ?? { entradas_realizadas: 0, saidas_realizadas: 0 }
  const fluxoInicial = await fluxoAgosto()
  const saldo = conta => saldoConta(conta, '2026-08-31')
  const venda = async (chave, values) => Number(ok(await post('/api/erp/vendas', { values: { cliente_id: 2201, data_venda: '2026-08-05', categoria_id: cat.receita, conta_financeira_id: 2201, local_estoque_id: 2201, ...values } }, chave), 201).record.id)
  const baixarReceber = (parcela, chave, values) => post(`/api/erp/contas-receber-parcelas/${parcela}/baixar`, { values: { conta_financeira_id: 2201, ...values } }, chave)
  const titulo = async (lado, chave, values) => ok(await post(`/api/erp/titulos/${lado}`, { values: { [lado === 'pagar' ? 'fornecedor_id' : 'cliente_id']: lado === 'pagar' ? 2202 : 2201,
    data_competencia: '2026-08-10', data_emissao: '2026-08-10', conta_financeira_id: 2201, categoria_id: lado === 'pagar' ? cat.adm : cat.receita, ...values } }, chave), 201)
  const estoqueEm = local => async produto => estoque(produto, local)
  const deposito = estoqueEm(2201)
  const versaoCompra = async id => Number((await q('SELECT versao FROM erp.compras WHERE id=$1', [id]))[0].versao)
  void versaoCompra

  await check('Cenário 2 — venda em 3 vezes de R$ 100: parcelas 33,33 + 33,33 + 33,34; soma diferente do total é recusada', async () => {
    const itens = [{ tipo: 'servico', item_id: 2201, quantidade: 1, valor_unitario: 100 }]
    const errada = await post('/api/erp/vendas', { values: { cliente_id: 2201, data_venda: '2026-08-05', categoria_id: cat.receita, conta_financeira_id: 2201, itens,
      parcelas: [{ data_vencimento: '2026-09-05', valor: 33.33 }, { data_vencimento: '2026-10-05', valor: 33.33 }, { data_vencimento: '2026-11-05', valor: 33.33 }] } }, 'c2-errada')
    assert.equal(errada.status, 422, '99,99 não fecha com 100')
    const id = await venda('c2-venda', { itens, parcelas: [{ data_vencimento: '2027-01-05', valor: 33.33 }, { data_vencimento: '2027-02-05', valor: 33.33 }, { data_vencimento: '2027-03-05', valor: 33.34 }] })
    ok(await acaoVenda(id, 'confirmar'))
    const parcelas = await parcelasReceber(id)
    assert.deepEqual(parcelas.map(p => [p.numero_parcela, p.valor, p.data_vencimento, p.status]),
      [[1, '33.33', '2027-01-05', 'aberto'], [2, '33.33', '2027-02-05', 'aberto'], [3, '33.34', '2027-03-05', 'aberto']])
    assert.equal(dinheiro(parcelas.reduce((s, p) => s + Number(p.valor), 0)), 100, 'soma exata, sem centavo perdido')
    esperado.receita += 100
  })

  let parcelaC3
  await check('Cenário 3 — recebimento parcial e depois o restante com juros: situação, valor recebido e saldo da conta', async () => {
    const id = await venda('c3-venda', { itens: [{ tipo: 'servico', item_id: 2201, quantidade: 1, valor_unitario: 300 }], parcelas: [{ data_vencimento: '2026-08-10', valor: 300 }] })
    ok(await acaoVenda(id, 'confirmar'))
    parcelaC3 = (await parcelasReceber(id))[0].id
    ok(await baixarReceber(parcelaC3, 'c3-parcial', { valor: 100, data_pagamento: '2026-08-12' }))
    assert.deepEqual((await parcelasReceber(id)).map(p => [p.valor_pago, p.status]), [['100.00', 'parcial']])
    ok(await baixarReceber(parcelaC3, 'c3-resto', { valor: 200, juros: 5, data_pagamento: '2026-08-20' }))
    const [p] = await parcelasReceber(id)
    assert.deepEqual([p.valor_pago, p.status, p.titulo], ['300.00', 'pago', 'pago'], 'juros não contam como principal pago')
    assert.deepEqual((await q("SELECT valor::text, juros::text, valor_liquido::text FROM erp.pagamentos WHERE chave_idempotencia='c3-resto'"))[0], { valor: '200.00', juros: '5.00', valor_liquido: '205.00' })
    esperado.receita += 300
    esperado.saldo[2201] += 100 + 205
    assert.equal(await saldo(2201), esperado.saldo[2201], '1.000 + 100 + 205')
  })

  await check('Cenário 4 — estorno de um recebimento: parcela volta a parcial, saldo volta; receber de novo quita', async () => {
    const pagamento = (await q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='c3-resto'"))[0].id
    ok(await post(`/api/erp/pagamentos/${pagamento}/estornar`, { motivo: 'Cheque devolvido' }, 'c4-estorno'))
    assert.deepEqual((await q('SELECT valor_pago::text, status FROM erp.contas_receber_parcelas WHERE id=$1', [parcelaC3]))[0], { valor_pago: '100.00', status: 'parcial' })
    esperado.saldo[2201] -= 205
    assert.equal(await saldo(2201), esperado.saldo[2201], 'o estorno tira os 205 (com juros) do saldo')
    // Estornar de novo devolve o estorno que já existe: não tira duas vezes.
    ok(await post(`/api/erp/pagamentos/${pagamento}/estornar`, { motivo: 'Repetido' }, 'c4-estorno-2'))
    assert.equal(Number((await q('SELECT count(*)::int n FROM erp.pagamentos WHERE estorno_de_pagamento_id=$1', [pagamento]))[0].n), 1, 'um estorno só')
    assert.equal(await saldo(2201), esperado.saldo[2201], 'saldo igual depois do pedido repetido')
    ok(await baixarReceber(parcelaC3, 'c4-novo', { valor: 200, data_pagamento: '2026-08-22' }))
    assert.deepEqual((await q('SELECT valor_pago::text, status FROM erp.contas_receber_parcelas WHERE id=$1', [parcelaC3]))[0], { valor_pago: '300.00', status: 'pago' })
    esperado.saldo[2201] += 200
    assert.equal(await saldo(2201), esperado.saldo[2201])
  })

  let vendaConvertida
  await check('Cenário 5 — orçamento aprovado e convertido: a venda sai com os mesmos itens, total e parcelas; converter de novo não duplica', async () => {
    const orc = await venda('c5-orcamento', { tipo_documento: 'orcamento', itens: [{ tipo: 'servico', item_id: 2201, quantidade: 2, valor_unitario: 150 }],
      parcelas: [{ data_vencimento: '2026-09-05', valor: 100 }, { data_vencimento: '2026-10-05', valor: 200 }] })
    const acao = async action => ok(await post(`/api/erp/orcamentos/${orc}/acao`, { action, expectedVersion: await versaoVenda(orc) }))
    await acao('enviar'); await acao('aprovar')
    ok(await post(`/api/erp/orcamentos/${orc}/converter`, { expectedVersion: await versaoVenda(orc) }))
    const [v] = await q(`SELECT v.id, v.total::text, v.status, v.categoria_id::text,
        (SELECT string_agg(i.quantidade::float8::text || 'x' || i.valor_unitario::float8::text, ',') FROM erp.vendas_itens i WHERE i.venda_id=v.id AND i.excluido_em IS NULL) AS itens,
        (SELECT string_agg(p.valor::text, ',' ORDER BY p.numero_parcela) FROM erp.vendas_recebimentos_previstos p WHERE p.venda_id=v.id AND p.excluido_em IS NULL) AS parcelas
      FROM erp.vendas v WHERE v.venda_origem_id=$1 AND v.tipo_documento='venda'`, [orc])
    assert.deepEqual([v.total, v.itens, v.parcelas, v.categoria_id], ['300.00', '2x150', '100.00,200.00', String(cat.receita)])
    await post(`/api/erp/orcamentos/${orc}/converter`, { expectedVersion: await versaoVenda(orc) })
    assert.equal(Number((await q("SELECT count(*)::int n FROM erp.vendas WHERE venda_origem_id=$1 AND tipo_documento='venda'", [orc]))[0].n), 1)
    if (v.status === 'rascunho') ok(await acaoVenda(Number(v.id), 'confirmar'))
    assert.deepEqual((await parcelasReceber(Number(v.id))).map(p => p.valor), ['100.00', '200.00'], 'contas a receber da venda convertida')
    // A venda nasce na data da conversão (quando o cliente aprovou), não na data do orçamento: entra na DRE do mês atual.
    assert.deepEqual((await q('SELECT data_venda::text AS d, data_competencia::text AS c FROM erp.vendas WHERE id=$1', [v.id]))[0], { d: hoje, c: hoje })
    vendaConvertida = Number(v.id)
  })

  await check('Cenário 8 — contrato mensal: uma venda por mês até hoje com o valor do contrato; processar de novo não duplica', async () => {
    const [a, m] = hoje.split('-').map(Number)
    const inicio = `${m <= 2 ? a - 1 : a}-${String(((m + 9) % 12) + 1).padStart(2, '0')}-01`
    ok(await post('/api/erp/operacoes/contratos', { values: { cliente_id: 2201, numero: 'CT-CENARIOS', descricao: 'Suporte mensal', servico_id: 2201, quantidade: 1, valor_unitario: 250,
      data_inicio: inicio, periodicidade: 'mensal', dia_vencimento: 10, categoria_id: cat.receita } }, 'c8-contrato'), 201)
    const contrato = Number((await q("SELECT id FROM erp.contratos_vendas WHERE empresa_id=1 AND numero='CT-CENARIOS'"))[0].id)
    const geradas = async () => q(`SELECT g.competencia::text, v.total::text, v.cliente_id::text FROM erp.contratos_vendas_geracoes g JOIN erp.vendas v ON v.id=g.venda_id WHERE g.contrato_id=$1 ORDER BY g.competencia`, [contrato])
    ok(await post('/api/erp/contratos/processar', { ate: hoje }))
    const primeira = await geradas()
    assert.equal(primeira.length, 3, `três meses desde ${inicio}: ${JSON.stringify(primeira)}`)
    assert.ok(primeira.every(g => g.total === '250.00' && g.cliente_id === '2201'))
    ok(await post('/api/erp/contratos/processar', { ate: hoje }))
    assert.equal((await geradas()).length, 3, 'reprocessar não duplica')
  })

  let compra1
  await check('Cenário 10 — compra em 2 vezes recebida: estoque entra, custo médio, contas a pagar e situação da compra', async () => {
    const r = ok(await post('/api/erp/compras', { values: { fornecedor_id: 2202, data_compra: '2026-08-03', categoria_id: cat.compras, conta_financeira_id: 2201, local_estoque_id: 2201,
      tipo_movimento: 'compra', gera_financeiro: true, itens: [{ produto_id: 2201, quantidade: 10, valor_unitario: 30 }],
      parcelas: [{ data_vencimento: '2026-09-03', valor: 150 }, { data_vencimento: '2026-10-03', valor: 150 }] } }, 'c10-compra'), 201)
    compra1 = Number(r.record.id)
    ok(await post(`/api/erp/compras/${compra1}/confirmar`, { values: {} }))
    const aPagar = await q("SELECT p.numero_parcela, p.valor::text, p.status FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.empresa_id=c.empresa_id AND p.conta_pagar_id=c.id WHERE c.compra_id=$1 ORDER BY p.numero_parcela", [compra1])
    assert.deepEqual(aPagar.map(p => [p.numero_parcela, p.valor, p.status]), [[1, '150.00', 'aberto'], [2, '150.00', 'aberto']])
    assert.deepEqual(await deposito(2201), { fisica: 0, reservada: 0, custo: 0 }, 'confirmar não mexe no estoque')
    const item = (await q('SELECT id FROM erp.compras_itens WHERE compra_id=$1', [compra1]))[0].id
    ok(await post(`/api/erp/compras/${compra1}/receber`, { items: [{ item_id: Number(item), quantidade: 10 }] }, 'c10-receber'))
    assert.deepEqual(await deposito(2201), { fisica: 10, reservada: 0, custo: 30 })
    assert.equal((await q('SELECT status FROM erp.compras WHERE id=$1', [compra1]))[0].status, 'recebida')
  })

  await check('Cenário 11 — segunda compra a outro preço: custo médio ponderado (10 × 30 + 5 × 42) ÷ 15 = 34', async () => {
    const r = ok(await post('/api/erp/compras', { values: { fornecedor_id: 2202, data_compra: '2026-08-04', categoria_id: cat.compras, conta_financeira_id: 2201, local_estoque_id: 2201,
      tipo_movimento: 'compra', gera_financeiro: true, itens: [{ produto_id: 2201, quantidade: 5, valor_unitario: 42 }], parcelas: [{ data_vencimento: '2026-09-04', valor: 210 }] } }, 'c11-compra'), 201)
    const id = Number(r.record.id)
    ok(await post(`/api/erp/compras/${id}/confirmar`, { values: {} }))
    const item = (await q('SELECT id FROM erp.compras_itens WHERE compra_id=$1', [id]))[0].id
    ok(await post(`/api/erp/compras/${id}/receber`, { items: [{ item_id: Number(item), quantidade: 5 }] }, 'c11-receber'))
    assert.deepEqual(await deposito(2201), { fisica: 15, reservada: 0, custo: 34 })
  })

  await check('Cenário 6 — venda pela tabela de preços com vendedora: preço da tabela aplicado e comissão da regra mais específica', async () => {
    const tabela = Number(ok(await post('/api/erp/tabelas-preco', { values: { nome: 'Tabela Cenários', itens: [{ tipo: 'produto', item_id: 2201, preco: 50 }] } }), 201).record.id)
    ok(await post('/api/erp/comissoes/regras', { values: { nome: 'Vendedora Cenários no produto', vendedor_id: 2203, produto_id: 2201, percentual: 8 } }), 201)
    const id = await venda('c6-venda', { vendedor_id: 2203, tabela_preco_id: tabela, itens: [{ tipo: 'produto', item_id: 2201, quantidade: 2 }], parcelas: [{ data_vencimento: '2026-09-05', valor: 100 }] })
    const [item] = await q('SELECT valor_unitario::float8 AS unit, preco_tabela::float8 AS tabela, total::text FROM erp.vendas_itens WHERE venda_id=$1', [id])
    assert.deepEqual(item, { unit: 50, tabela: 50, total: '100.00' }, 'sem preço informado, usa o da tabela (não o do cadastro, 60)')
    ok(await acaoVenda(id, 'confirmar', entregarDepois))
    assert.deepEqual((await q('SELECT vendedor_id::text, percentual::float8 AS pct, valor::text FROM erp.comissoes_lancamentos WHERE venda_id=$1', [id])),
      [{ vendedor_id: '2203', pct: 8, valor: '8.00' }], '8% de 100')
    assert.deepEqual(await deposito(2201), { fisica: 15, reservada: 2, custo: 34 })
    ok(await acaoVenda(id, 'atender'))
    assert.deepEqual(await deposito(2201), { fisica: 13, reservada: 0, custo: 34 })
    esperado.receita += 100
  })

  let vendaC12
  await check('Cenário 12 — venda depois das compras: sai do estoque pelo custo médio (34) e o CMV do mês sobe 3 × 34', async () => {
    const cmvAntes = await cmvDoMes()
    vendaC12 = await venda('c12-venda', { itens: [{ tipo: 'produto', item_id: 2201, quantidade: 3, valor_unitario: 60 }], parcelas: [{ data_vencimento: '2026-08-15', valor: 180 }] })
    ok(await acaoVenda(vendaC12, 'confirmar'))
    assert.deepEqual(await deposito(2201), { fisica: 10, reservada: 0, custo: 34 })
    const [saida] = await q('SELECT tipo, quantidade::float8 AS q, custo_unitario::float8 AS custo FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=2201 ORDER BY id DESC LIMIT 1')
    assert.deepEqual(saida, { tipo: 'saida', q: -3, custo: 34 })
    assert.equal(dinheiro(await cmvDoMes() - cmvAntes), -102, 'CMV na DRE: −3 × 34')
    esperado.receita += 180
  })

  await check('Cenário 7 — devolução parcial de venda já paga: estoque volta pelo custo e o reembolso vira conta a pagar ao cliente', async () => {
    const [parcela] = await parcelasReceber(vendaC12)
    ok(await baixarReceber(parcela.id, 'c7-pago', { valor: 180, data_pagamento: '2026-08-15' }))
    esperado.saldo[2201] += 180
    const item = Number((await q('SELECT id FROM erp.vendas_itens WHERE venda_id=$1', [vendaC12]))[0].id)
    const devolucao = ok(await post(`/api/erp/vendas/${vendaC12}/devolucoes`, { values: { data_devolucao: '2026-08-25', tratamento: 'reembolso', motivo: 'Produto com defeito',
      categoria_id: cat.comercial, data_vencimento: '2026-08-30', itens: [{ venda_item_id: item, quantidade: 1 }] } }, 'c7-devolucao'), 201)
    assert.equal(Number(devolucao.record.valor_total), 60)
    assert.deepEqual(await deposito(2201), { fisica: 11, reservada: 0, custo: 34 }, 'a unidade volta ao estoque sem mudar o custo médio')
    assert.deepEqual((await q('SELECT fornecedor_id::text, valor_total::text FROM erp.contas_pagar WHERE id=$1', [devolucao.record.conta_pagar_id]))[0], { fornecedor_id: '2201', valor_total: '60.00' })
    assert.equal(await saldo(2201), esperado.saldo[2201], 'o reembolso ainda não saiu do caixa: é uma conta a pagar')
    // Não devolve mais do que foi vendido.
    assert.equal((await post(`/api/erp/vendas/${vendaC12}/devolucoes`, { values: { data_devolucao: '2026-08-26', tratamento: 'credito', motivo: 'Demais', itens: [{ venda_item_id: item, quantidade: 3 }] } }, 'c7-demais')).status, 422)
  })

  await check('Cenário 9 — venda cancelada: parcelas canceladas e reserva de estoque desfeita', async () => {
    const id = await venda('c9-venda', { itens: [{ tipo: 'produto', item_id: 2201, quantidade: 2, valor_unitario: 60 }], parcelas: [{ data_vencimento: '2026-09-10', valor: 120 }] })
    ok(await acaoVenda(id, 'confirmar', entregarDepois))
    assert.equal((await deposito(2201)).reservada, 2)
    ok(await call(`/api/erp/vendas/${id}/cancelar`, { method: 'POST', body: { values: { expectedVersion: await versaoVenda(id), motivo: 'Cliente desistiu' } } }))
    assert.deepEqual(await deposito(2201), { fisica: 11, reservada: 0, custo: 34 })
    assert.deepEqual((await parcelasReceber(id)).map(p => p.status), ['cancelado'])
    assert.equal((await q('SELECT status FROM erp.vendas WHERE id=$1', [id]))[0].status, 'cancelada')
  })

  await check('Cenário 13 — despesa com rateio em 2 categorias e 2 centros de custo: cada parte no lugar certo; rateio que não fecha é recusado', async () => {
    const base = { fornecedor_id: 2202, descricao: 'Marketing e escritório', numero_documento: 'C13', valor_total: 1000, data_competencia: '2026-08-10', data_emissao: '2026-08-10',
      categoria_id: cat.adm, conta_financeira_id: 2201, parcelas: [{ data_vencimento: '2026-08-25', valor: 1000 }] }
    const errada = await post('/api/erp/contas-a-pagar', { values: { ...base, numero_documento: 'C13-X', rateios: [{ categoria_id: cat.adm, centro_custo_id: 2202, valor: 600 }, { categoria_id: cat.comercial, centro_custo_id: 2201, valor: 300 }] } }, 'c13-errada')
    assert.equal(errada.status, 422, 'rateio de 900 numa despesa de 1.000')
    const criada = ok(await post('/api/erp/contas-a-pagar', { values: { ...base, rateios: [{ categoria_id: cat.adm, centro_custo_id: 2202, valor: 600 }, { categoria_id: cat.comercial, centro_custo_id: 2201, valor: 400 }] } }, 'c13-despesa'), 201)
    const conta = Number(criada.record?.conta_id ?? criada.conta_id)
    assert.deepEqual(await q('SELECT categoria_id::text, centro_custo_id::text, valor::text FROM erp.rateios_financeiros WHERE conta_pagar_id=$1 AND excluido_em IS NULL ORDER BY valor DESC', [conta]),
      [{ categoria_id: String(cat.adm), centro_custo_id: '2202', valor: '600.00' }, { categoria_id: String(cat.comercial), centro_custo_id: '2201', valor: '400.00' }])
  })

  await check('Cenário 14 — despesa repetida todo mês: três competências (set, out, nov) e reprocessar não duplica', async () => {
    ok(await post('/api/erp/contas-a-pagar', { values: { fornecedor_id: 2202, descricao: 'Aluguel Cenários', numero_documento: 'ALUGUEL-CEN', valor_total: 500, data_competencia: '2026-09-05', data_emissao: '2026-09-05',
      categoria_id: cat.adm, conta_financeira_id: 2201, parcelas: [{ data_vencimento: '2026-09-10', valor: 500 }],
      repetir: true, recorrencia: { frequencia: 'mes', intervalo: 1, termino_tipo: 'ocorrencias', quantidade_ocorrencias: 3 } } }, 'c14-aluguel'), 201)
    const lista = async () => (await q("SELECT c.data_competencia::text AS comp, p.data_vencimento::text AS venc, p.valor::text FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id WHERE c.empresa_id=1 AND c.descricao='Aluguel Cenários' AND c.excluido_em IS NULL ORDER BY c.data_competencia"))
    ok(await post('/api/erp/recorrencias/processar', { ate: '2026-12-31' }))
    assert.deepEqual((await lista()).map(r => [r.comp, r.venc, r.valor]), [['2026-09-05', '2026-09-10', '500.00'], ['2026-10-05', '2026-10-10', '500.00'], ['2026-11-05', '2026-11-10', '500.00']])
    ok(await post('/api/erp/recorrencias/processar', { ate: '2027-06-30' }))
    assert.equal((await lista()).length, 3, 'termina na terceira, mesmo processando mais meses')
  })

  await check('Cenário 15 — movimentação com vários produtos e uma linha inválida: nada é gravado', async () => {
    const antes = [await deposito(2201), await deposito(2202)]
    const movs = async () => Number((await q('SELECT count(*)::int n FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id IN (2201,2202)'))[0].n)
    const quantas = await movs()
    const r = await post('/api/erp/operacoes/movimentacoes', { values: { tipo: 'entrada', local_estoque_id: 2201, itens: [{ produto_id: 2202, quantidade: 5, custo_unitario: 10 }, { produto_id: 2201, quantidade: 0 }] } }, 'c15-lote')
    assert.equal(r.status, 422)
    assert.deepEqual([await deposito(2201), await deposito(2202)], antes)
    assert.equal(await movs(), quantas)
    // Corrigida, entra tudo de uma vez.
    ok(await post('/api/erp/operacoes/movimentacoes', { values: { tipo: 'entrada', local_estoque_id: 2201, itens: [{ produto_id: 2202, quantidade: 5, custo_unitario: 10 }, { produto_id: 2201, quantidade: 1, custo_unitario: 34 }] } }, 'c15-lote-ok'), 201)
    assert.deepEqual([await deposito(2201), await deposito(2202)], [{ fisica: 12, reservada: 0, custo: 34 }, { fisica: 5, reservada: 0, custo: 10 }])
  })

  await check('Cenário 16 — inventário salvo para depois e concluído: só ajusta ao concluir, pela diferença e pelo custo médio', async () => {
    const inv = (chave, values) => post('/api/erp/operacoes/inventarios', { values: { local_estoque_id: 2201, motivo: 'Contagem de agosto', ...values } }, chave)
    const rascunho = ok(await inv('c16-parcial', { salvar_para_depois: true, itens: [{ produto_id: 2201, quantidade_contada: 11 }, { produto_id: 2202, quantidade_contada: null }] }), 201)
    assert.deepEqual(await deposito(2201), { fisica: 12, reservada: 0, custo: 34 }, 'salvar para depois não ajusta')
    ok(await inv('c16-fim', { inventario_id: rascunho.record.id, itens: [{ produto_id: 2201, quantidade_contada: 11, quantidade_sistema: 12 }, { produto_id: 2202, quantidade_contada: 5, quantidade_sistema: 5 }] }), 201)
    assert.deepEqual([await deposito(2201), await deposito(2202)], [{ fisica: 11, reservada: 0, custo: 34 }, { fisica: 5, reservada: 0, custo: 10 }])
    const [ajuste] = await q("SELECT tipo, quantidade::float8 AS q, custo_unitario::float8 AS custo FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND produto_id=2201 AND origem_tipo='inventario' ORDER BY id DESC LIMIT 1")
    assert.deepEqual(ajuste, { tipo: 'ajuste_saida', q: -1, custo: 34 }, 'falta de 1 unidade, sem mexer no produto 2 que bateu')
  })

  await check('Cenário 17 — ajuste de custo médio: quantidade igual, custo novo e registro no histórico', async () => {
    ok(await post('/api/erp/operacoes/movimentacoes', { values: { tipo: 'ajuste_custo', local_estoque_id: 2201, motivo: 'Nota do fornecedor corrigida', itens: [{ produto_id: 2202, custo_unitario: 12 }] } }, 'c17-custo'), 201)
    assert.deepEqual(await deposito(2202), { fisica: 5, reservada: 0, custo: 12 })
  })

  await check('Cenário 18 — transferência entre locais: o saldo total da empresa não muda e o custo vai junto', async () => {
    const total = async () => Number((await q('SELECT coalesce(sum(quantidade_fisica),0)::float8 AS t FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=2202'))[0].t)
    const antes = await total()
    ok(await post('/api/erp/operacoes/transferencias', { values: { data: hoje, local_origem_id: 2201, local_destino_id: 101, produto_id: 2202, quantidade: 2 } }, 'c18-transf'), 201)
    assert.deepEqual([await deposito(2202), await estoque(2202, 101)], [{ fisica: 3, reservada: 0, custo: 12 }, { fisica: 2, reservada: 0, custo: 12 }])
    assert.equal(await total(), antes)
    assert.equal((await post('/api/erp/operacoes/transferencias', { values: { data: hoje, local_origem_id: 2201, local_destino_id: 101, produto_id: 2202, quantidade: 50 } }, 'c18-demais')).status, 422, 'mais do que há no local')
  })

  await check('Cenário 19 — transferência entre contas bancárias: sai de uma, entra na outra; mesma conta é recusada', async () => {
    ok(await post('/api/erp/operacoes/transferencias-financeiras', { values: { data: '2026-08-28', conta_origem_id: 2201, conta_destino_id: 2202, valor: 300, descricao: 'Troco do caixa' } }, 'c19-transf'), 201)
    esperado.saldo[2201] -= 300; esperado.saldo[2202] += 300
    assert.deepEqual([await saldo(2201), await saldo(2202)], [esperado.saldo[2201], esperado.saldo[2202]])
    assert.equal((await post('/api/erp/operacoes/transferencias-financeiras', { values: { data: '2026-08-28', conta_origem_id: 2201, conta_destino_id: 2201, valor: 10 } }, 'c19-mesma')).status, 422)
  })

  let maquininha
  await check('Cenário 20 — recebimento no cartão pela maquininha: taxa de 2% como despesa, líquido na maquininha e repasse previsto em 30 dias', async () => {
    maquininha = Number(ok(await post('/api/erp/contas-financeiras', { values: { nome: 'Maquininha Cenários', tipo: 'maquininha', saldo_inicial: 0, data_saldo_inicial: '2026-08-01', status: 'ativo' } }), 201).record.id)
    const adquirente = Number(ok(await post('/api/erp/fornecedores', { values: { nome: 'Adquirente Cenários', tipo: 'PJ', status: 'ativo' } }), 201).record.id)
    const forma = ok(await post('/api/erp/financeiro/formas-pagamento', { values: { nome: 'Crédito Cenários', tipo: 'cartao_credito', taxa_percentual: 2, prazo_repasse_dias: 30, repasse: 'unico',
      conta_maquininha_id: maquininha, conta_destino_id: 2201, categoria_taxa_id: cat.taxas, adquirente_id: adquirente } }), 201)
    const t = await titulo('receber', 'c20-titulo', { descricao: 'Venda no cartão', numero_documento: 'C20', valor_total: 200, parcelas: [{ data_vencimento: '2026-08-18', valor: 200 }] })
    const pago = ok(await post(`/api/erp/contas-receber-parcelas/${t.installments[0].id}/baixar`, { values: { valor: 200, data_pagamento: '2026-08-18', metodo_pagamento_id: Number(forma.id), conta_financeira_id: 2201 } }, 'c20-baixa'))
    assert.deepEqual([pago.cartao.taxa, pago.cartao.liquido], [4, 196])
    assert.deepEqual(pago.cartao.repasses.map(r => [r.data, Number(r.valor)]), [['2026-09-17', 196]])
    assert.equal(await saldo(maquininha), 196, '200 recebidos − 4 de taxa, ainda na maquininha')
    assert.equal(await saldo(2201), esperado.saldo[2201], 'o banco só recebe no repasse')
    esperado.receita += 200
  })

  let pagamentoC21
  await check('Cenário 21 — conciliação: extrato importado casa com o recebimento; desfazer devolve o lançamento para pendente', async () => {
    const t = await titulo('receber', 'c21-titulo', { descricao: 'Pix de cliente', numero_documento: 'C21', valor_total: 150, conta_financeira_id: 2202, parcelas: [{ data_vencimento: '2026-08-29', valor: 150 }] })
    ok(await post(`/api/erp/contas-receber-parcelas/${t.installments[0].id}/baixar`, { values: { valor: 150, data_pagamento: '2026-08-29', conta_financeira_id: 2202 } }, 'c21-baixa'))
    esperado.receita += 150; esperado.saldo[2202] += 150
    pagamentoC21 = Number((await q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='c21-baixa'"))[0].id)
    const csv = ['Data;Histórico;Valor;Saldo', '29/08/2026;PIX CENARIOS CLIENTE;150,00;450,00'].join('\n')
    ok(await post('/api/erp/bancos/importar-ofx', { accountId: 2202, fileName: 'extrato-cenarios.csv', content: csv, format: 'csv',
      mapping: { coluna_data: 'Data', coluna_descricao: 'Histórico', coluna_valor: 'Valor', coluna_saldo: 'Saldo', formato_data: 'dd/mm/aaaa', separador: ';' } }), 201)
    const transacao = Number((await q("SELECT id FROM erp.transacoes_bancarias WHERE empresa_id=1 AND descricao='PIX CENARIOS CLIENTE'"))[0].id)
    const estado = async () => (await q('SELECT status FROM erp.transacoes_bancarias WHERE id=$1', [transacao]))[0].status
    const contador = async () => ok(await call('/api/erp/menu/contadores')).conciliar
    const pendentes = await contador()
    assert.equal(await estado(), 'pendente')
    ok(await post('/api/erp/operacoes/conciliar-transacao', { values: { transacao_bancaria_id: transacao, pagamento_id: pagamentoC21 } }, 'c21-conciliar'), 201)
    assert.equal(await estado(), 'conciliada')
    assert.equal(await contador(), pendentes - 1, 'o contador do menu baixa um')
    assert.equal(await saldo(2202), esperado.saldo[2202], 'conciliar não muda o saldo')
    ok(await post(`/api/erp/conciliacao/transacoes/${transacao}/desfazer`, { values: { motivo: 'Conferir de novo' } }))
    assert.equal(await estado(), 'pendente')
    assert.equal(await contador(), pendentes)
  })

  await check('Cenário 22 — renegociação: duas parcelas vencidas de 200 viram três de 120 com R$ 40 de desconto; soma que não fecha é recusada', async () => {
    const t = await titulo('receber', 'c22-titulo', { descricao: 'Serviço antigo', numero_documento: 'C22', valor_total: 400, data_competencia: '2026-07-01', data_emissao: '2026-07-01',
      parcelas: [{ data_vencimento: '2026-07-10', valor: 200 }, { data_vencimento: '2026-07-20', valor: 200 }] })
    const origens = t.installments.map(i => Number(i.id))
    const renegociar = (chave, values) => post('/api/erp/financeiro/renegociar', { values: { lado: 'receber', entidade_id: 2201, data_acordo: '2026-08-12', origens, encargos: 0, categoria_ajuste_id: cat.comercial, ...values } }, chave)
    assert.equal((await renegociar('c22-errada', { numero: 'AC-CEN-0', motivo: 'Soma errada', desconto: 40, destinos: [{ data_vencimento: '2026-09-12', valor: 300 }] })).status, 422)
    const acordo = ok(await renegociar('c22-acordo', { numero: 'AC-CEN-1', motivo: 'Acordo com o cliente', desconto: 40,
      destinos: [{ data_vencimento: '2026-09-12', valor: 120 }, { data_vencimento: '2026-10-12', valor: 120 }, { data_vencimento: '2026-11-12', valor: 120 }] }), 201)
    assert.deepEqual((await q('SELECT status FROM erp.contas_receber_parcelas WHERE id=ANY($1::bigint[]) ORDER BY id', [origens])).map(r => r.status), ['renegociado', 'renegociado'])
    assert.deepEqual((await q('SELECT valor::text, status FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1 ORDER BY numero_parcela', [acordo.titulo_id])).map(r => [r.valor, r.status]),
      [['120.00', 'aberto'], ['120.00', 'aberto'], ['120.00', 'aberto']])
  })

  await check('Cenário 23 — mês fechado: bloqueia lançar e receber com data do mês; reabrir libera', async () => {
    const fechamento = ok(await post('/api/erp/fechamentos', { modulo: 'financeiro', periodo_inicio: '2026-06-01', periodo_fim: '2026-06-30', motivo: 'Fechamento de junho' }))
    const lancar = chave => post('/api/erp/titulos/pagar', { values: { fornecedor_id: 2202, descricao: 'Despesa de junho', numero_documento: chave, valor_total: 80, data_competencia: '2026-06-15', data_emissao: '2026-06-15',
      categoria_id: cat.adm, conta_financeira_id: 2201, parcelas: [{ data_vencimento: '2026-06-30', valor: 80 }] } }, chave)
    const bloqueado = await lancar('c23-junho')
    assert.equal(bloqueado.status, 409); assert.equal(bloqueado.data.error.code, 'PERIOD_CLOSED')
    assert.equal(Number((await q("SELECT count(*)::int n FROM erp.contas_pagar WHERE empresa_id=1 AND numero_documento='c23-junho'"))[0].n), 0)
    ok(await call('/api/erp/fechamentos', { method: 'PATCH', body: { id: Number(fechamento.record.id), motivo: 'Lançamento esquecido' } }))
    const junho = ok(await lancar('c23-junho-2'), 201)
    ok(await post(`/api/erp/contas-pagar-parcelas/${junho.installments[0].id}/baixar`, { values: { valor: 80, conta_financeira_id: 2201, data_pagamento: '2026-06-20' } }, 'c23-pago'))
    // Estornar um pagamento de junho mexe em junho: com o mês fechado de novo, é recusado.
    const outro = ok(await post('/api/erp/fechamentos', { modulo: 'financeiro', periodo_inicio: '2026-06-01', periodo_fim: '2026-06-30', motivo: 'Fechar de novo' }))
    const pagamento = (await q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='c23-pago'"))[0].id
    const estorno = await post(`/api/erp/pagamentos/${pagamento}/estornar`, { motivo: 'Pago errado' }, 'c23-estorno')
    assert.equal(estorno.status, 409); assert.equal(estorno.data.error.code, 'PERIOD_CLOSED')
    ok(await call('/api/erp/fechamentos', { method: 'PATCH', body: { id: Number(outro.record.id), motivo: 'Corrigir pagamento' } }))
    ok(await post(`/api/erp/pagamentos/${pagamento}/estornar`, { motivo: 'Pago errado' }, 'c23-estorno-2'))
  })

  await check('Cenário 24 — DRE de agosto bate centavo a centavo: receita, despesas por categoria do rateio e taxa do cartão', async () => {
    const r = await dre('2026-08-01', '2026-08-31')
    const lancamentos = ok(await call(`/api/erp/relatorios/dre?inicio=2026-08-01&fim=2026-08-31&categoria_id=${cat.receita}`)).records
    assert.equal(linhaDre(r, 'Receita Cenários'), esperado.receita, `receita de agosto (${esperado.receita}): ${JSON.stringify(lancamentos)}`)
    assert.equal(linhaDre(r, 'Despesas administrativas Cenários'), -600, 'parte administrativa do rateio')
    assert.equal(linhaDre(r, 'Despesas comerciais Cenários'), -440, 'parte comercial do rateio (400) + desconto concedido no acordo de 12/08 (40)')
    assert.equal(linhaDre(r, 'Taxas de cartão Cenários'), -4, 'taxa da maquininha')
    // CO-06: as compras de estoque (300 + 210) não são despesa; viram CMV quando vendidas. Ficam em "Fora da DRE".
    assert.equal(linhaDre(r, 'Compras Cenários'), 0, 'compra de estoque não é despesa da DRE')
    assert.equal(dinheiro(r.fora_dre), -510, 'compras de estoque de agosto fora da DRE')
    const mesDaConversao = ok(await call(`/api/erp/relatorios/dre?inicio=${mesAtual}-01&fim=${fimMesAtual}&categoria_id=${cat.receita}`)).records
    const numeroConvertida = (await q('SELECT numero FROM erp.vendas WHERE id=$1', [vendaConvertida]))[0].numero
    assert.ok(mesDaConversao.some(l => Number(l.valor) === 300 && l.descricao.includes(numeroConvertida)), 'a venda do orçamento está no mês da conversão')
    // A venda cancelada (cenário 9) e o orçamento não entram; julho e setembro ficam nos seus meses.
    assert.equal(linhaDre(await dre('2026-09-01', '2026-09-30'), 'Despesas administrativas Cenários'), -500, 'aluguel de setembro')
    assert.equal(linhaDre(await dre('2026-07-01', '2026-07-31'), 'Receita Cenários'), 400, 'título renegociado continua em julho')
    // Visão de caixa: só o que entrou de fato em agosto nas categorias de receita.
    const caixa = ok(await call('/api/erp/relatorios/dre?inicio=2026-08-01&fim=2026-08-31&visao=caixa'))
    assert.ok(linhaDre(caixa, 'Receita Cenários') > 0)
    return { receita: esperado.receita }
  })

  await check('Cenário 25 — fechamento do caixa: saldos das contas, entradas de agosto no fluxo e contas em atraso do cliente', async () => {
    assert.deepEqual([await saldo(2201), await saldo(2202), await saldo(maquininha)], [esperado.saldo[2201], esperado.saldo[2202], 196],
      'banco: 1.000 + 100 + 200 + 180 − 300; caixa: 300 + 150; maquininha: 196')
    // Entradas realizadas em agosto (só estes cenários): 100 + 200 (após o estorno) + 180 + 150. Cartão entra só no repasse; transferência não é entrada.
    const fluxo = await fluxoAgosto()
    const entradas = dinheiro(Number(fluxo.entradas_realizadas) - Number(fluxoInicial.entradas_realizadas)), saidas = dinheiro(Number(fluxo.saidas_realizadas) - Number(fluxoInicial.saidas_realizadas))
    // Agosto: 100 + 200 (após o estorno) + 180 + 150. O estorno tem a data do recebimento estornado (20/08), então
    // anula os 205 no próprio agosto: fluxo de caixa e saldo das contas contam o mesmo passado.
    // Cartão entra só no repasse; transferência entre contas não é entrada.
    assert.equal(dinheiro(entradas - saidas), 630, JSON.stringify({ entradas, saidas, fluxo, fluxoInicial }))
    const [estorno] = await q("SELECT e.data_pagamento::text AS data, e.valor_liquido::text AS valor FROM erp.pagamentos o JOIN erp.pagamentos e ON e.estorno_de_pagamento_id=o.id WHERE o.chave_idempotencia='c3-resto'")
    assert.deepEqual(estorno, { data: '2026-08-20', valor: '205.00' }, 'o estorno tem a data do recebimento estornado')
    const saldoFinalFluxo = dinheiro(fluxo.saldo_mes) - dinheiro(fluxoInicial.saldo_mes)
    assert.equal(saldoFinalFluxo, 630, 'o fluxo de agosto soma o mesmo que mudou nos saldos das contas')
    const aging = ok(await call(`/api/erp/relatorios/aging-receber?from=2026-01-01&to=${hoje}`)).records.find(r => r.cliente === 'Cliente Cenários')
    const aberto = Number((await q(`SELECT coalesce(sum(p.valor - p.valor_pago),0)::numeric(14,2) AS v FROM erp.contas_receber c JOIN erp.contas_receber_parcelas p ON p.conta_receber_id=c.id
      WHERE c.empresa_id=1 AND c.cliente_id=2201 AND c.excluido_em IS NULL AND p.excluido_em IS NULL AND p.status IN ('aberto','parcial','vencido')`))[0].v)
    assert.equal(Number(aging.total), aberto, 'contas em atraso = tudo o que o cliente ainda deve')
    assert.ok(Number(aging.vencido) > 0 && Number(aging.a_vencer) > 0, 'tem parcela vencida (renegociação) e a vencer (venda em 3 vezes)')
    return { saldos: esperado.saldo, entradasAgosto: 630 }
  })

  // ---------------------------------------------------------------------------------------------------------------
  // Regras do stress test de 31/12/2026: cada cenário repete um erro encontrado e confere que não volta.
  // ---------------------------------------------------------------------------------------------------------------
  const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)
  const recusa = (r, regra, status = [400, 409, 422]) => { assert.ok([].concat(status).includes(r.status), `${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`); assert.match(JSON.stringify(r.data), regra) }
  const vendaDeServico = async (chave, valor, quantidade = 1) => {
    const id = await venda(chave, { itens: [{ tipo: 'servico', item_id: 2201, quantidade, valor_unitario: valor }], parcelas: [{ data_vencimento: '2026-09-05', valor: dinheiro(valor * quantidade) }] })
    ok(await acaoVenda(id, 'confirmar'))
    return { id, item: Number((await q('SELECT id FROM erp.vendas_itens WHERE venda_id=$1', [id]))[0].id), parcela: (await parcelasReceber(id))[0] }
  }

  await check('Cenário 26 — baixa com data futura é recusada (receber, pagar e renegociar)', async () => {
    const receber = await titulo('receber', 'c26-receber', { descricao: 'Futuro', numero_documento: 'C26R', valor_total: 50, parcelas: [{ data_vencimento: '2026-09-10', valor: 50 }] })
    const pagar = await titulo('pagar', 'c26-pagar', { descricao: 'Futuro', numero_documento: 'C26P', valor_total: 50, parcelas: [{ data_vencimento: '2026-09-10', valor: 50 }] })
    recusa(await baixarReceber(receber.installments[0].id, 'c26-r', { valor: 50, data_pagamento: amanha }), /futura/)
    recusa(await post(`/api/erp/contas-pagar-parcelas/${pagar.installments[0].id}/baixar`, { values: { valor: 50, conta_financeira_id: 2201, data_pagamento: amanha } }, 'c26-p'), /futura/)
    recusa(await post('/api/erp/financeiro/renegociar', { values: { lado: 'receber', origens: [Number(receber.installments[0].id)], data_acordo: amanha, motivo: 'Acordo futuro', destinos: [{ data_vencimento: amanha, valor: 50 }] } }, 'c26-acordo'), /futura/)
  })

  await check('Cenário 27 — título com pagamento estornado volta a ser editável e excluível; as parcelas recomeçam em 1', async () => {
    const t = await titulo('receber', 'c27-titulo', { descricao: 'Pago e estornado', numero_documento: 'C27', valor_total: 100, parcelas: [{ data_vencimento: '2026-09-10', valor: 100 }] })
    const id = Number(t.record?.id ?? t.id)
    const etag = async () => ({ 'If-Match': (await call(`/api/erp/titulos/receber/${id}`)).headers.get('etag') })
    const editar = async () => call(`/api/erp/titulos/receber/${id}`, { method: 'PATCH', headers: await etag(), body: { values: { cliente_id: 2201, descricao: 'Corrigido', numero_documento: 'C27', valor_total: 120, data_competencia: '2026-08-10', data_emissao: '2026-08-10',
      conta_financeira_id: 2201, categoria_id: cat.receita, parcelas: [{ data_vencimento: '2026-09-10', valor: 60 }, { data_vencimento: '2026-10-10', valor: 60 }] } } })
    ok(await baixarReceber(t.installments[0].id, 'c27-baixa', { valor: 40, data_pagamento: '2026-08-20' }))
    recusa(await editar(), /em vigor/)
    const pagamento = (await q("SELECT id FROM erp.pagamentos WHERE chave_idempotencia='c27-baixa'"))[0].id
    ok(await post(`/api/erp/pagamentos/${pagamento}/estornar`, { motivo: 'Lançado errado' }, 'c27-estorno'))
    ok(await editar())
    assert.deepEqual((await q('SELECT numero_parcela, valor::text FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1 AND excluido_em IS NULL ORDER BY numero_parcela', [id])).map(p => [p.numero_parcela, p.valor]), [[1, '60.00'], [2, '60.00']])
    ok(await call(`/api/erp/titulos/receber/${id}`, { method: 'DELETE', headers: await etag(), body: { motivo: 'Lançamento de teste' } }))
  })

  await check('Cenário 28 — devolver 1 a 1 soma o total da venda; o abatimento não se estorna; reembolso só do que foi pago', async () => {
    const v = await vendaDeServico('c28-venda', 91.82, 3)
    // Desconto de R$ 0,01 na venda faz a divisão por 3 não ser exata.
    const w = await venda('c28-centavo', { desconto: 0.01, tipo_desconto: 'valor', itens: [{ tipo: 'servico', item_id: 2201, quantidade: 3, valor_unitario: 91.83 }], parcelas: [{ data_vencimento: '2026-09-05', valor: 275.48 }] })
    ok(await acaoVenda(w, 'confirmar'))
    const itemW = Number((await q('SELECT id FROM erp.vendas_itens WHERE venda_id=$1', [w]))[0].id)
    const devolver = (venda, item, chave, extra) => post(`/api/erp/vendas/${venda}/devolucoes`, { values: { data_devolucao: '2026-08-25', tratamento: 'abater', motivo: 'Cliente devolveu', itens: [{ venda_item_id: item, quantidade: 1 }], ...extra } }, chave)
    let soma = 0
    for (const n of [1, 2, 3]) soma += Number(ok(await devolver(w, itemW, `c28-w${n}`), 201).record.valor_total)
    assert.equal(dinheiro(soma), 275.48, 'três devoluções somam a venda inteira')
    assert.equal((await parcelasReceber(w))[0].status, 'pago')

    const abatimento = (await q("SELECT id FROM erp.pagamentos WHERE conta_receber_parcela_id=$1 AND origem='devolucao' ORDER BY id LIMIT 1", [(await parcelasReceber(w))[0].id]))[0].id
    recusa(await post(`/api/erp/pagamentos/${abatimento}/estornar`, { motivo: 'Tentativa' }, 'c28-estorno'), /abatimento/)

    recusa(await devolver(v.id, v.item, 'c28-reembolso', { tratamento: 'reembolso', categoria_id: cat.comercial, data_vencimento: '2026-09-30' }), /recebido/)
    ok(await baixarReceber(v.parcela.id, 'c28-parcial', { valor: 91.82, data_pagamento: '2026-08-20' }))
    ok(await devolver(v.id, v.item, 'c28-reembolso-2', { tratamento: 'reembolso', categoria_id: cat.comercial, data_vencimento: '2026-09-30' }), 201)
  })

  await check('Cenário 29 — venda com data futura não confirma; parcela não vence antes da venda; CPF inválido é recusado', async () => {
    const itens = [{ tipo: 'servico', item_id: 2201, quantidade: 1, valor_unitario: 10 }]
    const futura = await venda('c29-futura', { data_venda: amanha, itens, parcelas: [{ data_vencimento: amanha, valor: 10 }] })
    recusa(await acaoVenda(futura, 'confirmar'), /futura/)
    recusa(await post('/api/erp/vendas', { values: { cliente_id: 2201, data_venda: '2026-08-05', categoria_id: cat.receita, itens, parcelas: [{ data_vencimento: '2026-08-04', valor: 10 }] } }, 'c29-vencida'), /antes da data da venda/)
    recusa(await post('/api/erp/clientes', { values: { nome: 'CPF errado', tipo: 'PF', documento: '123.456.789-00', status: 'ativo' } }), /inválido/)
    ok(await post('/api/erp/clientes', { values: { nome: 'CPF certo', tipo: 'PF', documento: '111.444.777-35', status: 'ativo' } }), 201)
  })

  await check('Cenário 30 — renegociar só com parcelas, motivo e vencimentos: cliente, número e data saem do próprio ERP', async () => {
    const t = await titulo('receber', 'c30-titulo', { descricao: 'Para renegociar', numero_documento: 'C30', valor_total: 90, parcelas: [{ data_vencimento: '2026-09-10', valor: 90 }] })
    const origem = Number(t.installments[0].id)
    const pedir = (chave, values) => post('/api/erp/financeiro/renegociar', { values: { lado: 'receber', motivo: 'Cliente pediu prazo', ...values } }, chave)
    recusa(await pedir('c30-a', { origens: ['abc'], destinos: [{ data_vencimento: '2026-10-10', valor: 90 }] }), /IDs das parcelas/)
    recusa(await pedir('c30-b', { origens: [origem], destinos: [{ data_vencimento: '2026-10-10', valor: 80 }] }), /somam R\$ 80,00/)
    const acordo = ok(await pedir('c30-c', { origens: [{ parcela_id: origem }], destinos: [{ data_vencimento: '2026-10-10', valor: 45 }, { data_vencimento: '2026-11-10', valor: 45 }] }), 201)
    assert.equal(acordo.status, 'efetivada')
    assert.equal(ok(await pedir('c30-c', { origens: [origem], destinos: [{ data_vencimento: '2026-10-10', valor: 45 }, { data_vencimento: '2026-11-10', valor: 45 }] })).id, acordo.id, 'repetir o pedido devolve o mesmo acordo')
  })

  await check('Cenário 31 — filtro "pendente" do financeiro traz os títulos em aberto', async () => {
    for (const url of ['/api/erp/titulos/receber?pageSize=50&status=pendente', '/api/erp/contas-a-receber?pageSize=50&filter.status=pendente']) {
      const { records } = ok(await call(url))
      assert.ok(records.length > 0, 'pendente não pode devolver zero')
      assert.deepEqual([...new Set(records.map(r => r.status))].filter(s => !['aberto', 'parcial', 'vencido'].includes(s)), [], `só o que ainda está em aberto: ${url}`)
    }
  })

  // ---------------------------------------------------------------------------------------------------------------
  // Regras do stress test avançado de 01/01/2027. O crédito usado ao mesmo tempo precisa de duas conexões de verdade:
  // está em pdv-banco.test.ts.
  // ---------------------------------------------------------------------------------------------------------------
  const parcelaDe = t => t.installments[0].id
  const pagamentoDe = async chave => Number((await q('SELECT id FROM erp.pagamentos WHERE chave_idempotencia=$1', [chave]))[0].id)

  await check('Cenário 32 — comissão com centavos já provisionada não impede cancelar nem devolver a venda', async () => {
    await db.exec(`INSERT INTO erp.entidades(id,empresa_id,nome,eh_vendedor,eh_fornecedor) VALUES(2205,1,'Vendedora Centavos',true,true)`)
    ok(await post('/api/erp/comissoes/regras', { values: { nome: 'Centavos', vendedor_id: 2205, percentual: 10 } }), 201)
    const nova = async (chave, valor, quantidade) => {
      const id = await venda(chave, { vendedor_id: 2205, itens: [{ tipo: 'servico', item_id: 2201, quantidade, valor_unitario: valor }], parcelas: [{ data_vencimento: '2026-09-05', valor: dinheiro(valor * quantidade) }] })
      ok(await acaoVenda(id, 'confirmar')); return id
    }
    const primeira = await nova('c32-a', 100, 1), segunda = await nova('c32-b', 33.3, 2)
    const { conta_pagar_id: provisao } = ok(await post('/api/erp/comissoes/pagar', { values: { vendedor_id: 2205, ate: hoje, categoria_id: cat.comercial, data_vencimento: '2026-09-30' } }, 'c32-pagar'))
    const devido = async () => (await q('SELECT valor_total::text AS v, status FROM erp.contas_pagar WHERE id=$1', [provisao]))[0]
    assert.equal((await devido()).v, '16.66')
    ok(await acaoVenda(primeira, 'cancelar', { motivo: 'Cliente desistiu' }))
    assert.deepEqual(await devido(), { v: '6.66', status: 'aberto' })
    const item = Number((await q('SELECT id FROM erp.vendas_itens WHERE venda_id=$1', [segunda]))[0].id)
    ok(await post(`/api/erp/vendas/${segunda}/devolucoes`, { values: { data_devolucao: '2026-08-25', tratamento: 'abater', motivo: 'Devolveu um', itens: [{ venda_item_id: item, quantidade: 1 }] } }, 'c32-dev'), 201)
    assert.deepEqual(await devido(), { v: '3.33', status: 'aberto' })
  })

  await check('Cenário 33 — juros, multa e desconto da baixa entram no resultado financeiro da DRE por competência; estorno anula', async () => {
    const mes = ['2026-06-01', '2026-06-30'], receber = 'Juros, multas e descontos em recebimentos', pagar = 'Juros, multas e descontos em pagamentos'
    const antes = await dre(...mes), caixa = async () => ok(await call(`/api/erp/relatorios/dre?inicio=${mes[0]}&fim=${mes[1]}&visao=caixa`)).subtotais.lucro_liquido, caixaAntes = await caixa()
    const datas = { data_competencia: '2026-06-02', data_emissao: '2026-06-02', valor_total: 100, parcelas: [{ data_vencimento: '2026-06-10', valor: 100 }] }
    const r = await titulo('receber', 'c33-r', { descricao: 'Com juros', numero_documento: 'C33R', ...datas }), p = await titulo('pagar', 'c33-p', { descricao: 'Com desconto', numero_documento: 'C33P', ...datas })
    ok(await baixarReceber(parcelaDe(r), 'c33-r1', { valor: 100, juros: 3.33, multa: 2, desconto: 1.5, data_pagamento: '2026-06-20' }))
    ok(await post(`/api/erp/contas-pagar-parcelas/${parcelaDe(p)}/baixar`, { values: { valor: 100, desconto: 7, juros: 1, conta_financeira_id: 2201, data_pagamento: '2026-06-20' } }, 'c33-p1'))
    const depois = await dre(...mes)
    assert.deepEqual([linhaDre(depois, receber), linhaDre(depois, pagar)], [dinheiro(linhaDre(antes, receber) + 3.83), dinheiro(linhaDre(antes, pagar) + 6)])
    const financeiro = d => dinheiro(d.grupos.find(g => g.codigo === 7).total)
    assert.equal(financeiro(depois), dinheiro(financeiro(antes) + 9.83), 'no grupo do resultado financeiro')
    assert.equal(dinheiro(depois.subtotais.lucro_liquido - antes.subtotais.lucro_liquido), 9.83)
    assert.equal(dinheiro(await caixa() - caixaAntes), 9.83, 'tudo pago no mês: caixa e competência dão o mesmo resultado')
    const lista = ok(await call(`/api/erp/relatorios/dre?inicio=${mes[0]}&fim=${mes[1]}&baixas=receber`)).records
    assert.ok(lista.some(l => l.descricao === 'Com juros' && Number(l.valor) === 3.83), JSON.stringify(lista))
    ok(await post(`/api/erp/pagamentos/${await pagamentoDe('c33-r1')}/estornar`, { motivo: 'Lançado errado' }, 'c33-e'))
    assert.equal(linhaDre(await dre(...mes), receber), linhaDre(antes, receber), 'o estorno anula os juros no mesmo mês')
  })

  await check('Cenário 34 — crédito de devolução usado ou estornado não vira receita financeira', async () => {
    const mes = ['2026-08-01', '2026-08-31'], lucro = async () => (await dre(...mes)).subtotais.lucro_liquido
    const origem = await vendaDeServico('c34-a', 80), destino = await vendaDeServico('c34-b', 80)
    ok(await baixarReceber(origem.parcela.id, 'c34-pago', { valor: 80, data_pagamento: '2026-08-20' }))
    const credito = ok(await post(`/api/erp/vendas/${origem.id}/devolucoes`, { values: { data_devolucao: '2026-08-25', tratamento: 'credito', motivo: 'Trocou', itens: [{ venda_item_id: origem.item, quantidade: 1 }] } }, 'c34-dev'), 201).record
    const antes = await lucro()
    ok(await post(`/api/erp/devolucoes/${credito.id}/usar-credito`, { values: { parcela_id: Number(destino.parcela.id), valor: 80, data: '2026-08-26' } }, 'c34-uso'))
    assert.equal(await lucro(), antes)
    ok(await post(`/api/erp/pagamentos/${await pagamentoDe('credito:c34-uso')}/estornar`, { motivo: 'Parcela errada' }, 'c34-estorno'))
    assert.equal(await lucro(), antes)
  })

  await check('Cenário 35 — "vence em 7 dias" conta a parcela que vence hoje', async () => {
    const soma = async () => Number(ok(await call('/api/erp/titulos/receber?pageSize=10')).summary.vence_em_7_dias), antes = await soma()
    await titulo('receber', 'c35', { descricao: 'Vence hoje', numero_documento: 'C35', valor_total: 12.34, parcelas: [{ data_vencimento: hoje, valor: 12.34 }] })
    assert.equal(dinheiro(await soma() - antes), 12.34)
  })

  await check('Cenário 36 — transferência com data futura, três casas decimais ou valor absurdo é recusada', async () => {
    const transferir = (chave, values) => post('/api/erp/operacoes/transferencias-financeiras', { values: { data: '2026-08-28', conta_origem_id: 2201, conta_destino_id: 2202, valor: 1, ...values } }, chave)
    recusa(await transferir('c36-a', { data: amanha }), /futura/)
    recusa(await transferir('c36-b', { valor: 1.005 }), /2 casas decimais/)
    recusa(await transferir('c36-c', { valor: 1e13 }), /100\.000\.000,00/)
    recusa(await transferir('c36-d', { valor: 0 }), /maior que zero/)
    ok(await transferir('c36-e', { valor: '10,29' }), 201)
    ok(await post('/api/erp/operacoes/transferencias-financeiras', { values: { data: '2026-08-28', conta_origem_id: 2202, conta_destino_id: 2201, valor: 10.29 } }, 'c36-volta'), 201)
  })

  await check('Cenário 37 — depois do estorno numa conta diferente, o título é editado sem pedir a conta', async () => {
    const t = await titulo('receber', 'c37', { descricao: 'Duas parcelas', numero_documento: 'C37', valor_total: 100, parcelas: [{ data_vencimento: '2026-09-10', valor: 50 }, { data_vencimento: '2026-10-10', valor: 50 }] })
    const id = t.record.id
    ok(await baixarReceber(parcelaDe(t), 'c37-baixa', { valor: 50, conta_financeira_id: 2202, data_pagamento: '2026-08-20' }))
    ok(await post(`/api/erp/pagamentos/${await pagamentoDe('c37-baixa')}/estornar`, { motivo: 'Conta errada' }, 'c37-estorno'))
    const etag = (await call(`/api/erp/titulos/receber/${id}`)).headers.get('etag')
    ok(await call(`/api/erp/titulos/receber/${id}`, { method: 'PATCH', headers: { 'If-Match': etag }, body: { values: { cliente_id: 2201, descricao: 'Corrigido', numero_documento: 'C37', valor_total: 100, data_competencia: '2026-08-10', data_emissao: '2026-08-10',
      categoria_id: cat.receita, parcelas: [{ data_vencimento: '2026-09-10', valor: 60 }, { data_vencimento: '2026-10-10', valor: 40 }] } } }))
    assert.deepEqual((await q('SELECT DISTINCT conta_financeira_id::text AS c FROM erp.contas_receber_parcelas WHERE conta_receber_id=$1 AND excluido_em IS NULL', [id])).map(r => r.c), ['2201'], 'fica a conta do título, não a da baixa estornada')
  })

  await check('Cenário 38 — estornar baixa de parcela renegociada explica que o acordo vem primeiro', async () => {
    const t = await titulo('receber', 'c38', { descricao: 'Parcial e acordo', numero_documento: 'C38', valor_total: 90, parcelas: [{ data_vencimento: '2026-09-10', valor: 90 }] })
    ok(await baixarReceber(parcelaDe(t), 'c38-baixa', { valor: 30, data_pagamento: '2026-08-20' }))
    const acordo = ok(await post('/api/erp/financeiro/renegociar', { values: { lado: 'receber', motivo: 'Mais prazo', origens: [Number(parcelaDe(t))], destinos: [{ data_vencimento: '2026-10-10', valor: 60 }] } }, 'c38-acordo'), 201)
    const estornar = async chave => post(`/api/erp/pagamentos/${await pagamentoDe('c38-baixa')}/estornar`, { motivo: 'Lançado errado' }, chave)
    recusa(await estornar('c38-a'), /foi renegociada .*Reverta o acordo/, 409)
    ok(await post('/api/erp/financeiro/reverter-renegociacao', { values: { renegociacao_id: Number(acordo.id), motivo: 'Acordo desfeito' } }, 'c38-reverter'))
    ok(await estornar('c38-b'))
  })

  await check('Cenário 39 — fatura do cartão de um mês futuro não fecha antes da hora', async () => {
    const cartao = ok(await post('/api/erp/cartoes-corporativos', { nome: 'Cartão Cenários', emissor_id: 2202, dia_fechamento: 28, dia_vencimento: 5, categoria_padrao_id: cat.adm }))
    const futuro = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 5)).toISOString().slice(0, 7)
    for (const data of ['2026-08-05', `${futuro}-05`]) ok(await post('/api/erp/cartoes-corporativos/lancamentos', { cartao_id: Number(cartao.id), data, descricao: 'Compra', valor: 20, parcelas: 1 }))
    const fechar = competencia => post('/api/erp/cartoes-corporativos/faturas', { cartao_id: Number(cartao.id), competencia })
    recusa(await fechar(futuro), /ainda não chegou/)
    assert.equal(ok(await fechar('2026-08')).total, 20)
  })

  const financeiro = (operacao, chave, values) => post(`/api/erp/financeiro/${operacao}`, { values }, chave)
  const estornarBaixa = (id, chave) => post(`/api/erp/pagamentos/${id}/estornar`, { motivo: 'Lançado errado' }, chave)
  const importar = async (conta, linhas, arquivo) => post('/api/erp/bancos/importar-ofx', { accountId: conta, fileName: `${arquivo}.csv`, content: ['Data;Historico;Valor', ...linhas].join('\n'), format: 'csv',
    mapping: { coluna_data: 'Data', coluna_descricao: 'Historico', coluna_valor: 'Valor', formato_data: 'dd/mm/aaaa', separador: ';' } })
  const transacaoDe = async descricao => (await q('SELECT id::int, status FROM erp.transacoes_bancarias WHERE empresa_id=1 AND descricao=$1', [descricao]))[0]
  const conciliar = (chave, values) => post('/api/erp/operacoes/conciliar-transacao', { values }, chave)
  const desfazer = async descricao => ok(await post(`/api/erp/conciliacao/transacoes/${(await transacaoDe(descricao)).id}/desfazer`, {}))
  const sugestoesDe = async descricao => { const { id } = await transacaoDe(descricao); return ok(await call('/api/erp/conciliacao/sugestoes')).records.filter(s => Number(s.transacao_id) === id) }
  const receberAvulso = async (chave, valor, values = {}) => { ok(await baixarReceber(parcelaDe(await titulo('receber', chave, { descricao: chave, numero_documento: chave.toUpperCase(), valor_total: valor, parcelas: [{ data_vencimento: '2026-08-25', valor }] })), `${chave}-baixa`, { valor, data_pagamento: '2026-08-25', ...values })); return pagamentoDe(`${chave}-baixa`) }
  const cartao = Number((await q("SELECT id FROM erp.metodos_pagamento WHERE empresa_id=1 AND nome='Crédito Cenários'"))[0].id)

  await check('Cenário 40 — estornar recebimento no cartão cancela também a parcela da taxa', async () => {
    const pagamento = await receberAvulso('c40', 200, { metodo_pagamento_id: cartao })
    ok(await estornarBaixa(pagamento, 'c40-estorno'))
    const taxa = await q("SELECT c.status, p.status AS parcela FROM erp.contas_pagar c JOIN erp.contas_pagar_parcelas p ON p.conta_pagar_id=c.id WHERE c.empresa_id=1 AND c.numero_documento=$1", [`CARTAO-${pagamento}`])
    assert.deepEqual(taxa, [{ status: 'cancelado', parcela: 'cancelado' }])
  })

  await check('Cenário 41 — metade no cartão e metade no banco: a segunda baixa respeita a conta escolhida e não gera taxa', async () => {
    const t = await titulo('receber', 'c41', { descricao: 'Cartão e banco', numero_documento: 'C41', valor_total: 100, parcelas: [{ data_vencimento: '2026-08-25', valor: 100 }] })
    ok(await baixarReceber(parcelaDe(t), 'c41-cartao', { valor: 40, data_pagamento: '2026-08-25', metodo_pagamento_id: cartao }))
    const [banco, maq] = [await saldo(2202), await saldo(maquininha)]
    const resto = ok(await baixarReceber(parcelaDe(t), 'c41-banco', { valor: 60, data_pagamento: '2026-08-25', conta_financeira_id: 2202 }))
    assert.equal(resto.cartao ?? null, null)
    assert.deepEqual([dinheiro(await saldo(2202) - banco), dinheiro(await saldo(maquininha) - maq)], [60, 0])
    for (const n of [0, 2.7, 25]) recusa(await baixarReceber(parcelaDe(await titulo('receber', `c41-${n}`, { descricao: 'x', numero_documento: `C41-${n}`, valor_total: 50, parcelas: [{ data_vencimento: '2026-08-25', valor: 50 }] })), `c41-b${n}`, { valor: 50, data_pagamento: '2026-08-25', metodo_pagamento_id: cartao, parcelas_cartao: n }), /parcelas/)
  })

  const adiantar = (chave, values) => financeiro('adiantamentos', chave, { lado: 'receber', tipo: 'constituicao', entidade_id: 2201, conta_financeira_id: 2201, valor: 70, data_movimento: '2026-08-26', motivo: 'Sinal', ...values })
  await check('Cenário 42 — adiantamento com data futura é recusado; o de hoje concilia com o extrato e o estorno do vínculo devolve a pendência', async () => {
    recusa(await adiantar('c42-futuro', { data_movimento: amanha }), /futura/)
    recusa(await adiantar('c42-casas', { valor: 1.005 }), /2 casas decimais/)
    const adiantamento = Number(ok(await adiantar('c42', {}), [200, 201]).id)
    ok(await importar(2201, ['26/08/2026;SINAL C42;70,00'], 'c42'), 201)
    assert.equal(String((await sugestoesDe('SINAL C42'))[0]?.adiantamento_id), String(adiantamento))
    ok(await conciliar('c42-conciliar', { transacao_bancaria_id: (await transacaoDe('SINAL C42')).id, adiantamento_id: adiantamento }), [200, 201])
    assert.equal((await transacaoDe('SINAL C42')).status, 'conciliada')
    await desfazer('SINAL C42')
    assert.equal((await transacaoDe('SINAL C42')).status, 'pendente')
  })

  await check('Cenário 43 — estornar pagamento conciliado devolve a linha do extrato para pendente', async () => {
    const pagamento = await receberAvulso('c43', 31.07)
    ok(await importar(2201, ['25/08/2026;PIX C43;31,07'], 'c43'), 201)
    ok(await conciliar('c43-conciliar', { transacao_bancaria_id: (await transacaoDe('PIX C43')).id, pagamento_id: pagamento }), [200, 201])
    ok(await estornarBaixa(pagamento, 'c43-estorno'))
    assert.equal((await transacaoDe('PIX C43')).status, 'pendente')
  })

  await check('Cenário 44 — o mesmo recebimento não é sugerido para duas linhas; conciliação parcial se completa depois', async () => {
    const pagamento = await receberAvulso('c44', 44.44)
    ok(await importar(2201, ['25/08/2026;PIX C44 A;44,44', '25/08/2026;PIX C44 B;44,44'], 'c44'), 201)
    const sugestoes = [...await sugestoesDe('PIX C44 A'), ...await sugestoesDe('PIX C44 B')]
    assert.equal(sugestoes.filter(s => Number(s.pagamento_id) === pagamento).length, 1)
    assert.ok(sugestoes.every(s => !s.segura), 'duas linhas iguais: nenhuma é segura')
    const transacao_bancaria_id = (await transacaoDe('PIX C44 A')).id
    ok(await conciliar('c44-parcial', { transacao_bancaria_id, pagamento_id: pagamento, valor_conciliado: 14.44 }), [200, 201])
    assert.equal((await transacaoDe('PIX C44 A')).status, 'pendente')
    ok(await conciliar('c44-resto', { transacao_bancaria_id, pagamento_id: pagamento }), [200, 201])
    assert.equal((await transacaoDe('PIX C44 A')).status, 'conciliada')
  })

  await check('Cenário 45 — repasse do cartão não fecha com um crédito de valor muito diferente', async () => {
    const pagamento = await receberAvulso('c45', 300, { metodo_pagamento_id: cartao })
    const [repasse] = await q('SELECT id::int FROM erp.transferencias_financeiras WHERE pagamento_origem_id=$1', [pagamento])
    ok(await importar(2201, ['24/09/2026;REPASSE C45 ERRADO;1,00', '24/09/2026;REPASSE C45;293,50'], 'c45'), 201)
    recusa(await conciliar('c45-a', { transacao_bancaria_id: (await transacaoDe('REPASSE C45 ERRADO')).id, transferencia_financeira_id: repasse.id }), /muito diferente do repasse/)
    ok(await conciliar('c45-b', { transacao_bancaria_id: (await transacaoDe('REPASSE C45')).id, transferencia_financeira_id: repasse.id }), [200, 201])
  })

  await check('Cenário 46 — extrato com linha ilegível ou data futura é recusado inteiro, dizendo a linha', async () => {
    recusa(await importar(2201, ['20/08/2026;C46 BOA;10,00', '20/08/2026;C46 RUIM;dez reais'], 'c46'), /3/, 422)
    assert.equal(await transacaoDe('C46 BOA'), undefined)
    recusa(await importar(2201, ['20/08/2090;C46 FUTURA;10,00'], 'c46-b'), /futura/, 422)
  })

  await check('Cenário 47 — rateio só aceita categoria do mesmo lado do título', async () => {
    const t = await titulo('pagar', 'c47', { descricao: 'Rateio', numero_documento: 'C47', valor_total: 100, parcelas: [{ data_vencimento: '2026-09-10', valor: 100 }] })
    const ratear = (chave, categoria_id) => financeiro('rateios', chave, { conta_id: Number(t.record.id), lado: 'pagar', rateios: [{ categoria_id, valor: 100 }] })
    recusa(await ratear('c47-a', cat.receita), /categoria/i)
    ok(await ratear('c47-b', cat.comercial), [200, 201])
  })

  await check('Cenário 48 — baixa e estorno no mesmo mês deixam o Fluxo de caixa como estava', async () => {
    const antes = await fluxoAgosto()
    ok(await estornarBaixa(await receberAvulso('c48', 77.7), 'c48-estorno'))
    const depois = await fluxoAgosto()
    assert.deepEqual(['entradas_realizadas', 'saidas_realizadas'].map(k => dinheiro(depois[k])), ['entradas_realizadas', 'saidas_realizadas'].map(k => dinheiro(antes[k])))
  })

  await check('Cenário 49 — campo desconhecido, ano absurdo e caractere inválido são recusados com mensagem', async () => {
    recusa(await post('/api/erp/produtos', { values: { nome: 'Campo errado', sku: 'C49', preco_venda: 10 } }, 'c49-a'), /use preco/, 422)
    recusa(await post('/api/erp/titulos/receber', { values: { cliente_id: 2201, descricao: 'Ano', numero_documento: 'C49', valor_total: 10, data_competencia: '2026-08-10', data_emissao: '2026-08-10', conta_financeira_id: 2201, categoria_id: cat.receita, parcelas: [{ data_vencimento: '0206-09-10', valor: 10 }] } }, 'c49-b'), /ano|data/i)
    recusa(await post('/api/erp/clientes', { values: { nome: 'Nulo\u0000', tipo: 'PJ', status: 'ativo' } }, 'c49-c'), /caractere/i, [400, 422])
  })

  await check('Cenário 50 — compra com meio centavo na conta (21,625 × 34,12) é aceita e arredonda para cima', async () => {
    const criada = ok(await post('/api/erp/compras', { values: { fornecedor_id: 2202, data_compra: '2026-08-10', categoria_id: cat.comercial, conta_financeira_id: 2201, local_estoque_id: 101, tipo_movimento: 'compra', gera_financeiro: true,
      itens: [{ produto_id: 2101, quantidade: 21.625, valor_unitario: 34.12 }, { produto_id: 2101, quantidade: 16.25, valor_unitario: 17.02 }] } }, 'c50'), 201)
    // 737,845 → 737,85; 276,575 → 276,58.
    assert.deepEqual((await q('SELECT total::text AS t FROM erp.compras_itens WHERE compra_id=$1 ORDER BY id', [criada.record.id])).map(r => r.t), ['737.85', '276.58'])
    assert.equal((await q('SELECT total::text AS t FROM erp.compras WHERE id=$1', [criada.record.id]))[0].t, '1014.43')
  })

  await check('Cenário 51 — orçamento convertido depois do vencimento: a parcela vencida passa a vencer hoje e a futura não muda', async () => {
    const dia = n => new Date(new Date(`${hoje}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10)
    const orcamento = Number(ok(await post('/api/erp/vendas', { values: { cliente_id: 2201, data_venda: dia(-20), tipo_documento: 'orcamento', categoria_id: cat.receita, conta_financeira_id: 2201, local_estoque_id: 101,
      itens: [{ tipo: 'servico', item_id: 2101, quantidade: 1, valor_unitario: 100 }], parcelas: [{ data_vencimento: dia(-10), valor: 50 }, { data_vencimento: dia(20), valor: 50 }] } }, 'c51'), 201).record.id)
    const venda = Number(ok(await post(`/api/erp/orcamentos/${orcamento}/converter`, { expectedVersion: await versaoVenda(orcamento) })).sale.id)
    ok(await acaoVenda(venda, 'confirmar'))
    assert.deepEqual((await parcelasReceber(venda)).map(p => [p.data_vencimento, p.valor]), [[hoje, '50.00'], [dia(20), '50.00']])
    // Confirmar de novo (clique repetido) diz que já está confirmada, e não que outra pessoa mexeu.
    recusa(await post(`/api/erp/vendas/${venda}/confirmar`, { values: { expectedVersion: 1 } }), /já está confirmada/, 409)
  })

  await check('Cenário 52 — ordem de serviço: cancelar exige motivo, que fica no histórico; previsão antes do início é recusada com o porquê', async () => {
    const nova = (chave, values) => post('/api/erp/ordens-servico', { cliente_id: 2201, data_inicio: '2026-08-10', itens: [{ tipo: 'servico', item_id: 2101, descricao: 'Serviço', quantidade: 1, valor_unitario: 100 }], ...values }, chave)
    recusa(await nova('c52-a', { previsao_entrega: '2026-08-01' }), /previsão de entrega não pode ser antes/, 422)
    const id = Number(ok(await nova('c52-b'), 201).record.id)
    recusa(await post(`/api/erp/ordens-servico/${id}/acao`, { action: 'cancelar', expectedVersion: 1 }), /motivo do cancelamento/, 422)
    ok(await post(`/api/erp/ordens-servico/${id}/acao`, { action: 'cancelar', expectedVersion: 1, motivo: 'Cliente desistiu' }))
    const [evento] = await q("SELECT dados->>'motivo' AS motivo FROM erp.ordens_servico_eventos WHERE ordem_servico_id=$1 AND status_novo='cancelada'", [id])
    assert.equal(evento.motivo, 'Cliente desistiu')
  })

  await check('Cenário 53 — regra de comissão com vigência invertida e meta em mês que não existe são recusadas dizendo o campo', async () => {
    recusa(await post('/api/erp/comissoes/regras', { values: { nome: 'C53', percentual: 5, vigencia_inicio: '2026-08-10', vigencia_fim: '2026-08-01' } }, 'c53-a'), /vigencia.fim/, 422)
    recusa(await post('/api/erp/metas-vendas', { values: { mes: '2026-13', valor: 100 } }, 'c53-b'), /mês da meta/, 422)
  })

  await check('Cenário 54 — mês fechado: a venda ainda é entregue e a compra recebida com estoque de hoje; valores, datas e cancelamento seguem travados', async () => {
    const compra = Number(ok(await post('/api/erp/compras', { values: { fornecedor_id: 2202, data_compra: '2026-03-10', categoria_id: cat.compras, conta_financeira_id: 2201, local_estoque_id: 2201, tipo_movimento: 'compra', gera_financeiro: true,
      itens: [{ produto_id: 2201, quantidade: 4, valor_unitario: 30 }], parcelas: [{ data_vencimento: '2026-04-10', valor: 120 }] } }, 'c54-compra'), 201).record.id)
    ok(await post(`/api/erp/compras/${compra}/confirmar`, { values: {} }))
    const item = Number((await q('SELECT id FROM erp.compras_itens WHERE compra_id=$1', [compra]))[0].id)
    const receber = (chave, quantidade) => post(`/api/erp/compras/${compra}/receber`, { items: [{ item_id: item, quantidade }] }, chave)
    ok(await receber('c54-r1', 2))
    const vender = async chave => { const id = await venda(chave, { data_venda: '2026-03-12', itens: [{ tipo: 'produto', item_id: 2201, quantidade: 1, valor_unitario: 90 }], parcelas: [{ data_vencimento: '2026-04-12', valor: 90 }] })
      ok(await acaoVenda(id, 'confirmar', entregarDepois)); return id }
    const entregue = await vender('c54-v1'), parada = await vender('c54-v2')
    const fechamento = ok(await post('/api/erp/fechamentos', { modulo: 'todos', periodo_inicio: '2026-03-01', periodo_fim: '2026-03-31', motivo: 'Fechamento de março' }))
    const dreAntes = await dre('2026-03-01', '2026-03-31')
    const { fisica } = await deposito(2201)
    ok(await receber('c54-r2', 2)); ok(await acaoVenda(entregue, 'atender'))
    assert.equal((await deposito(2201)).fisica, fisica + 1)
    assert.equal((await q('SELECT status FROM erp.compras WHERE id=$1', [compra]))[0].status, 'recebida')
    assert.equal((await q('SELECT atendimento_status AS s FROM erp.vendas WHERE id=$1', [entregue]))[0].s, 'atendido')
    assert.deepEqual(await dre('2026-03-01', '2026-03-31'), dreAntes, 'o resultado do mês fechado não muda')
    recusa(await acaoVenda(parada, 'cancelar'), /PERIOD_CLOSED|fechado/, 409)
    for (const [sql, id] of [["UPDATE erp.vendas SET observacoes='x', atendimento_status='atendido' WHERE id=$1", parada], ["UPDATE erp.vendas_itens SET quantidade_atendida=1, descricao='x' WHERE venda_id=$1", parada], ["UPDATE erp.compras SET status='confirmada' WHERE id=$1", compra]])
      await assert.rejects(q(sql, [id]), /fechado/)
    ok(await call('/api/erp/fechamentos', { method: 'PATCH', body: { id: Number(fechamento.record.id), motivo: 'Fim do cenário' } }))
  })

  await check('Cenário 55 — contrato com início no dia 1º e primeira venda no dia 31: uma venda por mês, no último dia', async () => {
    const contrato = Number(ok(await post('/api/erp/operacoes/contratos', { values: { cliente_id: 2201, numero: 'CT-C55', descricao: 'Ciclo pela primeira venda', servico_id: 2101, quantidade: 1, valor_unitario: 10,
      data_inicio: '2026-01-01', data_primeira_venda: '2026-01-31', periodicidade: 'mensal', dia_vencimento: 10, categoria_id: cat.receita } }, 'c55'), 201).record.id)
    ok(await post('/api/erp/contratos/processar', { ate: '2026-04-30' }))
    assert.deepEqual((await q('SELECT competencia::text AS c FROM erp.contratos_vendas_geracoes WHERE contrato_id=$1 ORDER BY 1', [contrato])).map(r => r.c), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    const [{ versao }] = await q('SELECT versao FROM erp.contratos_vendas WHERE id=$1', [contrato])
    ok(await call(`/api/erp/contratos/${contrato}`, { method: 'PATCH', body: { action: 'encerrar', expectedVersion: Number(versao), motivo: 'Fim do cenário' } }))
  })

  await check('Cenário 56 — meta de vendas: a devolução sai do vendido, no mês da venda', async () => {
    const meta = async () => { const [m] = ok(await call('/api/erp/metas-vendas?inicio=2026-08-01&fim=2026-08-31')).records.filter(r => r.vendedor.startsWith('Empresa')); return m }
    ok(await post('/api/erp/metas-vendas', { values: { mes: '2026-08', valor: 1000 } }, 'c56-meta'))
    const antes = Number((await meta()).realizado)
    const id = await venda('c56', { itens: [{ tipo: 'servico', item_id: 2201, quantidade: 2, valor_unitario: 100 }], parcelas: [{ data_vencimento: '2026-09-05', valor: 200 }] })
    ok(await acaoVenda(id, 'confirmar'))
    assert.equal(dinheiro((await meta()).realizado), dinheiro(antes + 200))
    const item = Number((await q('SELECT id FROM erp.vendas_itens WHERE venda_id=$1', [id]))[0].id)
    ok(await post(`/api/erp/vendas/${id}/devolucoes`, { values: { data_devolucao: '2026-09-01', tratamento: 'abater', motivo: 'Cliente devolveu', itens: [{ venda_item_id: item, quantidade: 1 }] } }, 'c56-dev'), 201)
    const depois = await meta()
    assert.equal(dinheiro(depois.realizado), dinheiro(antes + 100)); assert.equal(Number(depois.atingimento_percentual), Math.round((antes + 100) / 10 * 10) / 10)
  })

  const tituloAberto = async (lado, chave, valor, emissao, vencimento, extra = {}) => {
    const r = ok(await post(`/api/erp/titulos/${lado}`, { values: { [lado === 'receber' ? 'cliente_id' : 'fornecedor_id']: lado === 'receber' ? 2201 : 2202, descricao: chave, numero_documento: chave, valor_total: valor,
      data_competencia: emissao, data_emissao: emissao, categoria_id: lado === 'receber' ? cat.receita : cat.adm, conta_financeira_id: 2201, parcelas: [{ data_vencimento: vencimento, valor }], ...extra } }, chave), 201)
    return { id: Number(r.record.id), parcela: Number((await q(`SELECT id FROM erp.contas_${lado}_parcelas WHERE conta_${lado}_id=$1`, [r.record.id]))[0].id) }
  }
  const diferenca = (depois, antes) => Object.fromEntries(Object.keys(depois).map(k => [k, dinheiro(depois[k] - (antes[k] ?? 0))]))

  await check('Cenário 57 — contas em atraso numa data passada: só o emitido até ela, com o que foi pago depois ainda em aberto', async () => {
    for (const lado of ['receber', 'pagar']) {
      const posicao = async ate => { const r = ok(await call(`/api/erp/relatorios/aging-${lado}?from=2026-01-01&to=${ate}`)).records
        return { total: r.reduce((s, x) => s + Number(x.total), 0), vencido: r.reduce((s, x) => s + Number(x.vencido), 0) } }
      const datas = ['2026-05-31', '2026-06-30', '2026-07-31']
      const antes = Object.fromEntries(await Promise.all(datas.map(async d => [d, await posicao(d)])))
      const mudou = async d => diferenca(await posicao(d), antes[d])
      const velho = await tituloAberto(lado, `C57-V-${lado}`, 70, '2026-06-01', '2026-06-10')
      await tituloAberto(lado, `C57-N-${lado}`, 300, '2026-07-05', '2026-08-20')
      const pagar = (chave, valor, data) => post(`/api/erp/contas-${lado}-parcelas/${velho.parcela}/baixar`, { values: { valor, data_pagamento: data, conta_financeira_id: 2201 } }, `${chave}-${lado}`)
      ok(await pagar('c57-a', 20, '2026-06-20'))
      const resto = ok(await pagar('c57-b', 50, '2026-07-10'))
      assert.deepEqual(await mudou('2026-05-31'), { total: 0, vencido: 0 }, 'nenhum dos dois existia')
      assert.deepEqual(await mudou('2026-06-30'), { total: 50, vencido: 50 }, '70 − 20 pagos até junho; os 50 de julho ainda não')
      assert.deepEqual(await mudou('2026-07-31'), { total: 300, vencido: 0 }, 'o velho foi quitado; o novo ainda vai vencer')
      ok(await post(`/api/erp/pagamentos/${resto.payment.id}/estornar`, { motivo: 'Cenário 57' }, `c57-estorno-${lado}`))
      assert.deepEqual(await mudou('2026-07-31'), { total: 350, vencido: 50 }, 'pagamento estornado não conta')
    }
  })

  await check('Cenário 58 — previsões fora dos totais, dos dois lados, e mostradas em separado', async () => {
    const resumo = async () => { const r = ok(await call('/api/erp/resumo')); return { receber: r.saldoReceber, pagar: r.saldoPagar, vencido: r.receberVencido, prevR: r.previsaoReceber, prevP: r.previsaoPagar } }
    const gerencial = async () => { const r = ok(await call('/api/erp/resumo/profissional')); return { receber: Number(r.saldo_receber), pagar: Number(r.saldo_pagar), vencido: Number(r.receber_vencido), prevR: Number(r.previsao_receber), prevP: Number(r.previsao_pagar) } }
    const painel = async previsoes => { const r = ok(await call(`/api/erp/dashboards/financeiro?from=2026-07-01&to=2026-07-31${previsoes ? '&includeForecast=true' : ''}`))
      return Object.fromEntries((r.metrics ?? r.content.metrics).filter(m => m.key !== 'saldo' && m.key !== 'proximos').map(m => [m.key, m.value])) }
    const posicao = async () => Object.fromEntries(ok(await call('/api/erp/relatorios/posicao-financeira?from=2026-07-01&to=2026-07-31')).records.map(r => [`${r.tipo}-${r.status}`, Number(r.saldo)]))
    const ler = async () => [await resumo(), await gerencial(), await painel(false), await painel(true), await posicao()]
    const antes = await ler()
    await tituloAberto('receber', 'C58-R', 100, '2026-07-01', '2026-07-20', { tipo_lancamento: 'previsao' })
    await tituloAberto('pagar', 'C58-P', 40, '2026-07-01', '2026-07-20', { tipo_lancamento: 'previsao' })
    const depois = await ler(), mudou = depois.map((d, i) => diferenca(d, antes[i]))
    const separado = { receber: 0, pagar: 0, vencido: 0, prevR: 100, prevP: 40 }
    assert.deepEqual(mudou[0], separado); assert.deepEqual(mudou[1], separado)
    assert.deepEqual(mudou[2], { receber: 0, pagar: 0, 'receber-vencido': 0, 'pagar-vencido': 0, 'previsoes-receber': 100, previsoes: 40 })
    assert.deepEqual(mudou[3], { receber: 100, pagar: 40, 'receber-vencido': 100, 'pagar-vencido': 40, 'previsoes-receber': 100, previsoes: 40 }, 'ao marcar "Incluir previsões"')
    assert.deepEqual(Object.fromEntries(Object.entries(mudou[4]).filter(([, v]) => v)), { 'receber-previsao': 100, 'pagar-previsao': 40 })
    const lista = ok(await call('/api/erp/dashboards/financeiro/registros?source=receber&from=2026-07-01&to=2026-07-31&status=previsao&includeForecast=true'))
    assert.ok(lista.records.some(r => r.label === 'C58-R'))
  })

  await check('Cenário 59 — conta inativa: transferência (entrada ou saída) e linha de extrato recusadas; repetir a já feita devolve a mesma', async () => {
    const conta = Number(ok(await post('/api/erp/contas-financeiras', { values: { nome: 'Conta C59', tipo: 'banco', saldo_inicial: 50, data_saldo_inicial: '2026-08-01', status: 'ativo' } }), 201).record.id)
    const transferir = (chave, de, para) => post('/api/erp/operacoes/transferencias-financeiras', { values: { data: '2026-08-28', conta_origem_id: de, conta_destino_id: para, valor: 1 } }, chave)
    const feita = ok(await transferir('c59-ok', conta, 2201), 201).record.id
    await q('UPDATE erp.contas_financeiras SET ativo=false WHERE id=$1', [conta])
    recusa(await transferir('c59-sai', conta, 2201), /reative a conta/, 422); recusa(await transferir('c59-entra', 2201, conta), /reative a conta/, 422)
    assert.equal(ok(await transferir('c59-ok', conta, 2201), 201).record.id, feita)
    recusa(await post('/api/erp/operacoes/conciliacao-bancaria', { values: { conta_financeira_id: conta, data: '2026-08-28', tipo: 'credito', valor: 5, descricao: 'x' } }, 'c59-ext'), /inativa/, 422)
    await q('UPDATE erp.contas_financeiras SET ativo=true WHERE id=$1', [conta])
    ok(await transferir('c59-sai', conta, 2201), 201); ok(await transferir('c59-volta', 2201, conta), 201)
  })

  await check('Cenário 60 — repetir o recebimento no cartão com outro parcelamento é recusado', async () => {
    const forma = Number((await q("SELECT id FROM erp.metodos_pagamento WHERE empresa_id=1 AND conta_maquininha_id=$1 ORDER BY id LIMIT 1", [maquininha]))[0].id)
    const { parcela } = await tituloAberto('receber', 'C60', 300, '2026-08-01', '2026-08-20')
    const baixar = n => post(`/api/erp/contas-receber-parcelas/${parcela}/baixar`, { values: { valor: 300, data_pagamento: '2026-08-10', metodo_pagamento_id: forma, parcelas_cartao: n } }, 'c60')
    const id = ok(await baixar(3)).payment.id
    assert.equal(ok(await baixar(3)).payment.id, id)
    recusa(await baixar(6), /outro conteúdo/, 409)
  })

  await check('Cenário 61 — extrato: repetição diferente não altera a linha gravada, e o OFX avisa a identificação repetida com outro valor', async () => {
    const linha = (values, conta = 2202) => post('/api/erp/operacoes/conciliacao-bancaria', { values: { conta_financeira_id: conta, data: '2026-08-28', tipo: 'credito', valor: 100, descricao: 'Pix original', ...values } }, 'c61')
    const id = ok(await linha({}), 201).record.id
    assert.equal(ok(await linha({}), 201).record.id, id)
    for (const v of [{ valor: 501 }, { tipo: 'debito' }, { descricao: 'Segunda' }, { data: '2026-08-27' }, { contraparte: 'Outro' }]) recusa(await linha(v), /Nada foi alterado/, 409)
    assert.deepEqual(await q("SELECT tipo, valor::text, descricao FROM erp.transacoes_bancarias WHERE id=$1", [id]), [{ tipo: 'credito', valor: '100.00', descricao: 'Pix original' }])
    assert.notEqual(ok(await linha({}, 2201), 201).record.id, id, 'em outra conta é outra transação')
    const ofx = linhas => `<OFX><BANKTRANLIST>${linhas.map(([f, v, m]) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>20260828<TRNAMT>${v}<FITID>${f}<MEMO>${m}</STMTTRN>`).join('')}</BANKTRANLIST></OFX>`
    const importar = async (nome, linhas) => ok(await post('/api/erp/bancos/importar-ofx', { accountId: 2202, fileName: nome, content: ofx(linhas), applyRules: false, lookalikes: 'import' }), 201)
    assert.equal((await importar('c61-a.ofx', [['C61-1', '100.00', 'Pix A']])).aviso, undefined)
    const igual = await importar('c61-b.ofx', [['C61-1', '100.00', 'Pix A'], ['C61-2', '7.00', 'Novo']])
    assert.deepEqual([igual.imported, igual.ignored, igual.aviso], [1, 1, undefined], 'repetida igual não gera aviso')
    const outra = await importar('c61-c.ofx', [['C61-1', '-501.00', 'Pix B']])
    assert.deepEqual([outra.imported, outra.ignored, outra.total_divergentes], [0, 1, 1])
    assert.match(outra.aviso, /1 linha não entrou.*saída de R\$ 501,00.*já havia.*entrada de R\$ 100,00/)
  })

  await check('Cenário 62 — listas de contas a receber e a pagar: previsão fora dos cartões, do total e do contador do menu, em cartão próprio', async () => {
    const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)
    for (const lado of ['receber', 'pagar']) {
      const ler = async () => { const r = ok(await call(`/api/erp/contas-a-${lado}?pageSize=100&query=C62-${lado}`)); return { r, k: Object.fromEntries(Object.entries(r.kpis).map(([id, v]) => [id, [v.valor, v.quantidade]])) } }
      const contador = async () => ok(await call('/api/erp/menu/contadores'))[lado]
      const antes = await contador()
      const previsao = await tituloAberto(lado, `C62-${lado}-P`, 90, ontem, ontem, { tipo_lancamento: 'previsao' })
      assert.equal(await contador(), antes, 'previsão não conta no menu')
      await tituloAberto(lado, `C62-${lado}-E`, 30, ontem, ontem)
      assert.equal(await contador(), antes + 1)
      const { r, k } = await ler()
      assert.deepEqual(k, { vencidos: [30, 1], hoje: [0, 0], a_vencer: [0, 0], quitados: [0, 0], previsoes: [90, 1], todos: [30, 2] })
      assert.deepEqual(r.summary, { overdue: 30, dueToday: 0, upcoming: 0, paid: 0, forecast: 90, total: 30 })
      const vencidas = ok(await call(`/api/erp/contas-a-${lado}?query=C62-${lado}&filter.status=vencido`))
      assert.deepEqual(vencidas.records.map(x => Number(x.valor)), [30], 'o filtro Vencido não traz previsão')
      ok(await post('/api/erp/financeiro/efetivar-previsao', { values: { conta_id: previsao.id, lado } }))
      assert.deepEqual((await ler()).k, { vencidos: [120, 2], hoje: [0, 0], a_vencer: [0, 0], quitados: [0, 0], previsoes: [0, 0], todos: [120, 2] }, 'efetivada, passa a contar')
    }
  })

  await check('Cenário 63 — "copiar realizado" traz o resultado da DRE do ano, com devoluções, CMV e juros, e o reajuste vale para tudo', async () => {
    const ano = Number(hoje.slice(0, 4))
    for (const base of new Set([2026, ano])) {
      const relatorio = await dre(`${base}-01-01`, `${base}-12-31`)
      const copiado = ok(await post('/api/erp/orcamentos-financeiros', { values: { ano: base, nome: `C63 ${base}`, copiar_realizado_de: base } }), 201)
      const comparado = ok(await call(`/api/erp/orcamentos-financeiros?id=${copiado.id}&comparar=1&ate_mes=12`))
      for (const l of comparado.linhas.filter(l => l.codigo !== 0)) assert.equal(l.desvio, 0, `${base}: ${l.grupo} orçado ${l.orcado}, realizado ${l.realizado}`)
      assert.equal(dinheiro(comparado.resultado.orcado), dinheiro(relatorio.subtotais.lucro_liquido - relatorio.nao_classificado), 'sem os lançamentos sem categoria')
      const lista = ok(await call('/api/erp/orcamentos-financeiros')).records.find(o => o.id === copiado.id)
      assert.equal(dinheiro(lista.resultado_orcado), dinheiro(comparado.resultado.orcado), 'mesmo resultado na lista de orçamentos')
    }
    const detalhe = async id => ok(await call(`/api/erp/orcamentos-financeiros?id=${id}`))
    const soma = (d, linha) => dinheiro(d.linhas.filter(l => l.linha === linha).reduce((s, l) => s + Number(l.valor), 0))
    const maior = ok(await post('/api/erp/orcamentos-financeiros', { values: { ano: 2030, nome: 'C63 +10%', copiar_realizado_de: 2026, reajuste_percentual: 10 } }), 201)
    const d = await detalhe(maior.id)
    const [dev] = await q("SELECT sum(mes.v) v FROM (SELECT round(sum(valor_total)*1.1,2) v FROM erp.devolucoes WHERE empresa_id=1 AND extract(year FROM data_devolucao)=2026 GROUP BY extract(month FROM data_devolucao)) mes")
    assert.ok(Number(dev.v) > 0); assert.equal(soma(d, 'devolucoes'), dinheiro(dev.v))
    // A tela salva de volta as mesmas linhas, com um mês negativo permitido só nas linhas sem categoria.
    const salvar = linhas => post('/api/erp/orcamentos-financeiros', { id: Number(maior.id), expectedVersion: 1, values: { ano: 2030, nome: 'C63 +10%', linhas } })
    recusa(await salvar([{ categoria_id: cat.adm, mes: 1, valor: -5 }]), /positivos/, 422)
    recusa(await salvar([{ categoria_id: cat.adm, linha: 'cmv', mes: 1, valor: 5 }]), /uma das duas/, 422); recusa(await salvar([{ mes: 1, valor: 5 }]), /uma das duas/, 422)
    ok(await salvar([{ linha: 'cmv', mes: 1, valor: 200 }, { linha: 'encargos_receber', mes: 1, valor: -5 }, { categoria_id: cat.receita, mes: 1, valor: 1000 }]))
    const novo = ok(await call(`/api/erp/orcamentos-financeiros?id=${maior.id}&comparar=1`))
    assert.equal(novo.resultado.orcado, 795); assert.equal(novo.linhas.find(l => l.codigo === 3).orcado, -200); assert.equal(novo.linhas.find(l => l.codigo === 7).orcado, -5)
  })

  await check('Cenário 64 — fechar período que ainda não terminou é recusado; até ontem é aceito', async () => {
    const dia = n => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
    const fechar = (inicio, fim) => post('/api/erp/fechamentos', { modulo: 'compras', periodo_inicio: inicio, periodo_fim: fim })
    for (const fim of [dia(0), dia(1), fimMesAtual, '2099-12-31']) recusa(await fechar(dia(-1), fim), /ainda não terminou/, 422)
    assert.equal(Number((await q("SELECT count(*)::int n FROM erp.fechamentos_periodos WHERE empresa_id=1 AND modulo='compras' AND reaberto_em IS NULL"))[0].n), 0)
    const feito = ok(await fechar(dia(-1), dia(-1)))
    ok(await call('/api/erp/fechamentos', { method: 'PATCH', body: { id: Number(feito.record.id), motivo: 'Fim do cenário' } }))
  })
}
