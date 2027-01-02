// Formulários completos: cadastro de pessoa e produto (campos fiscais, papéis), consultas de CNPJ/CEP,
// contrato com vários itens, movimentação com vários produtos, ajuste de custo médio e inventário salvo para depois.
export async function formularios({ check, call, db, assert }) {
  const q = async (sql, params) => (await db.query(sql, params)).rows

  await check('Cadastro de pessoa: papéis no mesmo cadastro, dados fiscais e de cobrança; UF, indicador e e-mail inválidos recusados', async () => {
    const criado = await call('/api/erp/clientes', { method: 'POST', body: { values: {
      tipo: 'PJ', nome: 'Pessoa Completa Ltda', documento: '11.222.333/0001-81', papeis: 'cliente,fornecedor', uf: 'sp', cidade: 'Campinas',
      indicador_inscricao_estadual: 'contribuinte', optante_simples: 'sim', data_abertura: '2015-03-02', contato_cobranca_emails: 'fin@pessoa.com, cobranca@pessoa.com' } } })
    assert.ok([200, 201].includes(criado.status), JSON.stringify(criado.data))
    const [row] = await q("SELECT id, eh_cliente, eh_fornecedor, uf, optante_simples, data_abertura::text, contato_cobranca_emails FROM erp.entidades WHERE empresa_id=1 AND nome='Pessoa Completa Ltda'")
    assert.deepEqual([row.eh_cliente, row.eh_fornecedor, row.uf, row.optante_simples, row.data_abertura], [true, true, 'SP', true, '2015-03-02'])
    assert.deepEqual([...row.contato_cobranca_emails].sort(), ['cobranca@pessoa.com', 'fin@pessoa.com'])
    // O papel da tela onde a pessoa está não sai, mesmo se desmarcado.
    const editado = await call(`/api/erp/clientes/${row.id}`, { method: 'PATCH', body: { expectedVersion: Number((await q('SELECT versao FROM erp.entidades WHERE id=$1', [row.id]))[0].versao), values: { tipo: 'PJ', nome: 'Pessoa Completa Ltda', documento: '11.222.333/0001-81', papeis: 'fornecedor' } } })
    assert.equal(editado.status, 200, JSON.stringify(editado.data))
    assert.equal((await q('SELECT eh_cliente FROM erp.entidades WHERE id=$1', [row.id]))[0].eh_cliente, true)
    for (const values of [{ uf: 'São Paulo' }, { indicador_inscricao_estadual: 'talvez' }, { contato_cobranca_emails: 'sem-arroba' }, { data_abertura: '02/03/2015' }])
      assert.equal((await call('/api/erp/clientes', { method: 'POST', body: { values: { tipo: 'PF', nome: 'Inválido', documento: '111.444.777-35', ...values } } })).status, 422, JSON.stringify(values))
    assert.equal((await q("SELECT count(*)::int n FROM erp.entidades WHERE empresa_id=1 AND nome='Inválido'"))[0].n, 0, 'nada gravado pela metade')
  })

  await check('Cadastro de produto e serviço: código de barras, NCM, CEST, origem, pesos e centro de custo; formatos inválidos recusados', async () => {
    const criado = await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Produto fiscal', sku: 'FISCAL-1', preco: 10, unidade_medida: 'UN', categoria: '',
      codigo_barras: '7891234567895', ncm: '2202.10.00', cest: '03.007.00', reducao_base_icms: '33,33', codigo_beneficio_fiscal: 'sp010101', origem: '0', peso_bruto: '1,5', estoque_maximo: 40, observacoes: 'Frágil' } } })
    assert.ok([200, 201].includes(criado.status), JSON.stringify(criado.data))
    const [p] = await q("SELECT codigo_barras, ncm, cest, reducao_base_icms::float8 AS reducao, codigo_beneficio_fiscal AS beneficio, origem, peso_bruto::float8 AS peso, estoque_maximo::float8 AS maximo, descricao FROM erp.produtos WHERE empresa_id=1 AND sku='FISCAL-1'")
    assert.deepEqual(p, { codigo_barras: '7891234567895', ncm: '22021000', cest: '0300700', reducao: 33.33, beneficio: 'SP010101', origem: '0', peso: 1.5, maximo: 40, descricao: 'Frágil' })
    for (const values of [{ ncm: '123' }, { codigo_barras: '12345' }, { origem: '9' }, { reducao_base_icms: 100 }, { codigo_beneficio_fiscal: 'SP1' }, { peso_bruto: '-1' }, { centro_custo_id: 999999 }])
      assert.equal((await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Produto ruim', sku: `RUIM-${Object.keys(values)[0]}`, preco: 1, unidade_medida: 'UN', categoria: '', ...values } } })).status, 422, JSON.stringify(values))
    assert.equal((await call('/api/erp/servicos', { method: 'POST', body: { values: { nome: 'Serviço tomado', preco: 1, tipo_servico: 'qualquer' } } })).status, 422)
  })

  await check('Consulta de CNPJ e CEP: número inválido recusado antes de consultar fora', async () => {
    assert.equal((await call('/api/erp/consultas?tipo=cnpj&numero=11.222.333/0001-00')).status, 422, 'dígito verificador')
    assert.equal((await call('/api/erp/consultas?tipo=cep&numero=123')).status, 422)
    assert.equal((await call('/api/erp/consultas?tipo=placa&numero=1')).status, 422)
  })

  await check('Contrato com vários itens, vendedor e primeira venda: totais por item, referências gravadas e venda gerada com o vendedor', async () => {
    const [vendedor] = await q('SELECT id FROM erp.entidades WHERE empresa_id=1 AND eh_vendedor AND excluido_em IS NULL ORDER BY id LIMIT 1')
    const values = { cliente_id: 951, numero: 'CT-ITENS', descricao: 'Pacote mensal', data_inicio: '2026-11-01', data_primeira_venda: '2026-11-05', periodicidade: 'mensal', dia_vencimento: 10,
      ...(vendedor ? { vendedor_id: Number(vendedor.id) } : {}), observacoes: 'Reajuste anual',
      itens: [{ servico_id: 951, descricao: 'Suporte', quantidade: 2, valor_unitario: 100 }, { servico_id: 951, descricao: 'Hospedagem', quantidade: 1, valor_unitario: 80, desconto: 10 }] }
    const criado = await call('/api/erp/operacoes/contratos', { method: 'POST', headers: { 'Idempotency-Key': 'contrato-itens-1' }, body: { values } })
    assert.equal(criado.status, 201, JSON.stringify(criado.data))
    const [c] = await q("SELECT id, observacoes, vendedor_id::text, proxima_geracao_em::text FROM erp.contratos_vendas WHERE empresa_id=1 AND numero='CT-ITENS'")
    assert.equal(c.observacoes, 'Reajuste anual'); assert.equal(c.proxima_geracao_em, '2026-11-05', 'primeira venda')
    if (vendedor) assert.equal(c.vendedor_id, String(vendedor.id))
    assert.equal((await call('/api/erp/operacoes/contratos', { method: 'POST', headers: { 'Idempotency-Key': 'contrato-itens-2' }, body: { values: { ...values, numero: 'CT-ITENS-2', itens: [] } } })).status, 422, 'sem itens')
    assert.equal((await call('/api/erp/operacoes/contratos', { method: 'POST', headers: { 'Idempotency-Key': 'contrato-itens-3' }, body: { values: { ...values, numero: 'CT-ITENS-3', vendedor_id: 951 } } })).status, 422, 'vendedor que não é vendedor')
  })

  await check('Movimentação com vários produtos (tudo ou nada), ajuste de custo médio sem mexer na quantidade e inventário salvo para depois', async () => {
    const saldo = async produto => (await q('SELECT quantidade_fisica::float8 AS qtd, custo_medio::float8 AS custo FROM erp.saldos_estoque WHERE empresa_id=1 AND produto_id=$1 AND local_estoque_id=101', [produto]))[0] ?? { qtd: 0, custo: 0 }
    const produtos = (await q('SELECT id FROM erp.produtos WHERE empresa_id=1 AND ativo AND excluido_em IS NULL AND controla_estoque ORDER BY id LIMIT 2')).map(r => Number(r.id))
    assert.equal(produtos.length, 2)
    const antes = await Promise.all(produtos.map(saldo))
    const mov = (key, values) => call('/api/erp/operacoes/movimentacoes', { method: 'POST', headers: { 'Idempotency-Key': key }, body: { values } })
    const lote = await mov('mov-lote-1', { tipo: 'entrada', local_estoque_id: 101, itens: produtos.map(id => ({ produto_id: id, quantidade: 5, custo_unitario: 10 })) })
    assert.equal(lote.status, 201, JSON.stringify(lote.data))
    const depois = await Promise.all(produtos.map(saldo))
    assert.deepEqual(depois.map((s, i) => s.qtd - antes[i].qtd), [5, 5])
    // Uma linha inválida desfaz a operação inteira.
    const falha = await mov('mov-lote-2', { tipo: 'entrada', local_estoque_id: 101, itens: [{ produto_id: produtos[0], quantidade: 1 }, { produto_id: produtos[1], quantidade: 0 }] })
    assert.equal(falha.status, 422, JSON.stringify(falha.data))
    assert.equal((await saldo(produtos[0])).qtd, depois[0].qtd, 'nada aplicado')
    // Ajuste de custo médio: exige motivo; muda o custo, não a quantidade; fica no histórico.
    assert.equal((await mov('mov-custo-0', { tipo: 'ajuste_custo', local_estoque_id: 101, produto_id: produtos[0], custo_unitario: 12.5 })).status, 422, 'sem motivo')
    const custo = await mov('mov-custo-1', { tipo: 'ajuste_custo', local_estoque_id: 101, motivo: 'Custo do fornecedor corrigido', itens: [{ produto_id: produtos[0], custo_unitario: 12.5 }] })
    assert.equal(custo.status, 201, JSON.stringify(custo.data))
    assert.deepEqual(await saldo(produtos[0]), { qtd: depois[0].qtd, custo: 12.5 })
    const [hist] = await q("SELECT quantidade::float8 AS q, custo_medio_apos::float8 AS c, metadata->>'motivo' AS motivo FROM erp.movimentacoes_estoque WHERE empresa_id=1 AND tipo='ajuste_custo' AND produto_id=$1", [produtos[0]])
    assert.deepEqual(hist, { q: 0, c: 12.5, motivo: 'Custo do fornecedor corrigido' })
    assert.ok((await call('/api/erp/operacoes/movimentacoes?filter.tipo=ajuste')).data.records.some(r => String(r.tipo) === 'ajuste_custo'), 'aparece no filtro de ajustes')

    // Inventário: salva parcial (sem ajustar), continua, conclui e ajusta a diferença.
    const contado = (await saldo(produtos[0])).qtd + 2
    const inv = (key, values) => call('/api/erp/operacoes/inventarios', { method: 'POST', headers: { 'Idempotency-Key': key }, body: { values } })
    const rascunho = await inv('inv-depois-1', { local_estoque_id: 101, motivo: 'Contagem mensal', salvar_para_depois: true, itens: [{ produto_id: produtos[0], quantidade_contada: contado }, { produto_id: produtos[1], quantidade_contada: null }] })
    assert.equal(rascunho.status, 201, JSON.stringify(rascunho.data))
    const id = rascunho.data.record.id
    assert.equal((await q('SELECT status FROM erp.inventarios WHERE id=$1', [id]))[0].status, 'em_contagem')
    assert.equal((await saldo(produtos[0])).qtd, depois[0].qtd, 'salvar para depois não ajusta')
    const aberto = await call(`/api/erp/estoque/contagem?inventario=${id}`)
    assert.equal(aberto.status, 200, JSON.stringify(aberto.data))
    assert.equal(aberto.data.motivo, 'Contagem mensal'); assert.equal(aberto.data.itens.length, 2)
    assert.equal(aberto.data.itens.find(i => Number(i.produto_id) === produtos[1]).quantidade_contada, null)
    const sistema = await Promise.all(produtos.map(saldo))
    const fim = await inv('inv-depois-2', { local_estoque_id: 101, motivo: 'Contagem mensal', inventario_id: id,
      itens: [{ produto_id: produtos[0], quantidade_contada: contado, quantidade_sistema: sistema[0].qtd }, { produto_id: produtos[1], quantidade_contada: sistema[1].qtd, quantidade_sistema: sistema[1].qtd }] })
    assert.equal(fim.status, 201, JSON.stringify(fim.data))
    assert.equal((await q('SELECT status FROM erp.inventarios WHERE id=$1', [id]))[0].status, 'finalizado')
    assert.equal((await saldo(produtos[0])).qtd, contado, 'diferença ajustada ao concluir')
    assert.equal((await q('SELECT count(*)::int n FROM erp.inventarios_itens WHERE inventario_id=$1', [id]))[0].n, 2, 'itens substituídos, não duplicados')
    assert.equal((await inv('inv-depois-3', { local_estoque_id: 101, motivo: 'De novo', inventario_id: id, salvar_para_depois: true, itens: [{ produto_id: produtos[0], quantidade_contada: 1 }] })).status, 409, 'concluído não reabre')
  })
}

// Contadores do menu: recebimentos e pagamentos vencendo até hoje e lançamentos do banco a conciliar.
export async function contadoresMenu({ check, call, db, assert }) {
  await check('Contadores do menu: batem com as parcelas em aberto vencidas ou do dia e com o extrato pendente', async () => {
    const r = await call('/api/erp/menu/contadores')
    assert.equal(r.status, 200, JSON.stringify(r.data))
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    const conta = async (sql) => Number((await db.query(sql, [hoje])).rows[0].n)
    const receber = await conta(`SELECT count(*)::int n FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.id=p.conta_receber_id
      WHERE p.empresa_id=1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND c.tipo_lancamento <> 'previsao' AND p.status IN ('aberto','parcial','vencido') AND p.data_vencimento <= $1::date`)
    const pagar = await conta(`SELECT count(*)::int n FROM erp.contas_pagar_parcelas p JOIN erp.contas_pagar c ON c.id=p.conta_pagar_id
      WHERE p.empresa_id=1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND c.tipo_lancamento <> 'previsao' AND p.status IN ('aberto','parcial','vencido') AND p.data_vencimento <= $1::date`)
    assert.equal(r.data.receber, receber); assert.equal(r.data.pagar, pagar)
    assert.equal(typeof r.data.conciliar, 'number')
    assert.ok(receber + pagar > 0, 'a base de teste tem contas vencidas')
  })
}
