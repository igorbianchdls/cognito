// Cenários de negócio de ponta a ponta, pela API: cada passo confere os números exatos (valores, parcelas, estoque e
// saldo da conta). Rodam dentro do tests/erp/api-http-smoke.mjs (mesmo banco em memória, rotas reais, sessão de teste).
// Cada cenário cria os próprios cadastros (ids 2100+), para não depender da ordem dos outros testes.
export async function cenariosNegocio({ check, call, db, assert }) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const versaoVenda = async id => Number((await q('SELECT versao FROM erp.vendas WHERE id=$1', [id]))[0].versao)
  const acaoVenda = async (id, acao) => call(`/api/erp/vendas/${id}/${acao}`, { method: 'POST', body: { values: { expectedVersion: await versaoVenda(id) } } })
  const estoque = async (produto, local = 101) => {
    const [r] = await q('SELECT quantidade_fisica::float8 AS fisica, quantidade_reservada::float8 AS reservada, custo_medio::float8 AS custo FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=$2', [produto, local])
    return r ?? { fisica: 0, reservada: 0, custo: 0 }
  }
  // Saldo da conta como o painel financeiro mostra (saldo inicial + recebido − pago).
  const saldoConta = async (conta, ate = '2026-10-31') => {
    const painel = await call(`/api/erp/dashboards/financeiro?from=2026-10-01&to=${ate}`)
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

    // Confirmar: gera a conta a receber e reserva o estoque, sem tirar.
    const confirmada = await acaoVenda(id, 'confirmar')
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
}
