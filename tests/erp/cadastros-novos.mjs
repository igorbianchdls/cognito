// Unidades de medida, marcas e tabela de preços com ajuste automático (a venda usa o preço calculado).
const centavos = v => Math.round(Number(v) * 100)

export async function cadastrosNovos({ check, call, db, assert }) {
  await check('Unidades de medida e marcas: lista inicial, criar, repetida recusada, produto com marca e unidade, abreviação em uso protegida', async () => {
    const unidades = (await call('/api/erp/unidades-medida?pageSize=100')).data
    assert.ok(unidades.records.some(u => u.abreviacao === 'UN') && unidades.records.some(u => u.abreviacao === 'KG'), 'lista inicial')
    const fardo = await call('/api/erp/unidades-medida', { method: 'POST', body: { values: { nome: 'Fardo', abreviacao: 'FD' } } })
    assert.equal(fardo.status, 201, JSON.stringify(fardo.data))
    assert.equal((await call('/api/erp/unidades-medida', { method: 'POST', body: { values: { nome: 'Fardo de novo', abreviacao: 'FD' } } })).status, 409, 'abreviação repetida')
    assert.equal((await call('/api/erp/unidades-medida', { method: 'POST', body: { values: { nome: 'Errada', abreviacao: 'a b' } } })).status, 422, 'abreviação inválida')
    assert.equal((await call('/api/erp/marcas', { method: 'POST', body: { values: { nome: '' } } })).status, 422, 'marca sem nome')
    const marca = await call('/api/erp/marcas', { method: 'POST', body: { values: { nome: 'Marca Teste' } } })
    assert.equal(marca.status, 201, JSON.stringify(marca.data))
    assert.equal((await call('/api/erp/marcas', { method: 'POST', body: { values: { nome: 'marca teste' } } })).status, 409, 'marca repetida (sem diferenciar maiúsculas)')
    const produto = await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Produto com marca', sku: 'MARCA-1', preco: 50, unidade_medida: 'fd', marca_id: marca.data.id, categoria: '' } } })
    assert.ok([200, 201].includes(produto.status), JSON.stringify(produto.data))
    const salvo = (await db.query("SELECT unidade_medida, marca_id::text FROM erp.produtos WHERE sku = 'MARCA-1'")).rows[0]
    assert.deepEqual(salvo, { unidade_medida: 'FD', marca_id: String(marca.data.id) }, 'unidade padronizada e marca gravada')
    // Unidade fora da lista (API, importação) entra na lista.
    const outro = await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Produto em rolo', sku: 'ROLO-1', preco: 10, unidade_medida: 'RL', categoria: '' } } })
    assert.ok([200, 201].includes(outro.status), JSON.stringify(outro.data))
    assert.ok((await call('/api/erp/unidades-medida?pageSize=100&query=RL')).data.records.some(u => u.abreviacao === 'RL'), 'unidade nova registrada')
    // Marca inexistente recusada; filtro por marca e contagem de produtos.
    assert.equal((await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Sem marca válida', sku: 'MARCA-X', preco: 1, unidade_medida: 'UN', marca_id: 999999, categoria: '' } } })).status, 422)
    const porMarca = (await call(`/api/erp/produtos?pageSize=100&filter.marca_id=${marca.data.id}`)).data
    assert.deepEqual(porMarca.records.map(r => r.sku), ['MARCA-1'], 'filtro por marca')
    assert.equal(porMarca.records[0].marca, 'Marca Teste')
    assert.equal((await call('/api/erp/marcas?pageSize=100&query=Marca Teste')).data.records[0].produtos, 1)
    // A abreviação em uso não muda (o produto guarda o texto); o nome muda.
    assert.equal((await call(`/api/erp/unidades-medida/${fardo.data.id}`, { method: 'PATCH', body: { values: { nome: 'Fardo', abreviacao: 'FR' } } })).status, 409)
    assert.equal((await call(`/api/erp/unidades-medida/${fardo.data.id}`, { method: 'PATCH', body: { values: { nome: 'Fardo plástico', abreviacao: 'FD' } } })).status, 200)
    // Inativar marca: some da lista de ativas e não pode ser escolhida em produto novo.
    assert.equal((await call(`/api/erp/marcas/${marca.data.id}`, { method: 'PATCH', body: { values: { nome: 'Marca Teste', status: 'inativo' } } })).status, 200)
    assert.equal((await call('/api/erp/marcas?filter.status=ativo&query=Marca Teste')).data.total, 0)
    assert.equal((await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Outro', sku: 'MARCA-2', preco: 1, unidade_medida: 'UN', marca_id: marca.data.id, categoria: '' } } })).status, 422)
    return { unidades: unidades.total, marca: marca.data.id }
  })

  await check('Tabela de preços automática: −10% do cadastro para todos os produtos (inclusive novos); arredondamento; serviço fora do tipo usa o cadastro; regra preservada por quem não a envia', async () => {
    const produto = (await db.query('SELECT id, preco_venda::float8 AS preco FROM erp.produtos WHERE empresa_id = 1 AND ativo AND excluido_em IS NULL AND preco_venda > 0 ORDER BY id LIMIT 1')).rows[0]
    const servico = (await db.query('SELECT id, preco::float8 AS preco FROM erp.servicos WHERE empresa_id = 1 AND ativo AND excluido_em IS NULL AND preco > 0 ORDER BY id LIMIT 1')).rows[0]
    assert.ok(produto && servico, 'há produto e serviço com preço')
    const criada = await call('/api/erp/tabelas-preco', { method: 'POST', body: { values: {
      nome: 'Atacado automático', tipo_itens: 'produtos', metodo_ajuste: 'automatico', ajuste_operacao: 'subtrair', ajuste_tipo: 'percentual', ajuste_valor: 10, todos_itens: true } } })
    assert.equal(criada.status, 201, JSON.stringify(criada.data))
    const tabela = criada.data.record
    assert.deepEqual([tabela.metodo_ajuste, tabela.tipo_itens, tabela.todos_itens, Number(tabela.ajuste_valor)], ['automatico', 'produtos', true, 10])
    // Recusas: desconto acima de 100%, "todos" sem automático, item de outro tipo.
    assert.equal((await call('/api/erp/tabelas-preco', { method: 'POST', body: { values: { nome: 'Demais', metodo_ajuste: 'automatico', ajuste_tipo: 'percentual', ajuste_operacao: 'subtrair', ajuste_valor: 120 } } })).status, 422)
    assert.equal((await call('/api/erp/tabelas-preco', { method: 'POST', body: { values: { nome: 'Todos manual', metodo_ajuste: 'manual', todos_itens: true } } })).status, 422)
    assert.equal((await call('/api/erp/tabelas-preco', { method: 'POST', body: { values: { nome: 'Só produtos', tipo_itens: 'produtos', itens: [{ tipo: 'servico', item_id: Number(servico.id), preco: 1 }] } } })).status, 422)

    const venda = async (chave, itens) => {
      const r = await call('/api/erp/vendas', { method: 'POST', headers: { 'Idempotency-Key': chave }, body: { values: {
        cliente_id: 303, data_venda: '2026-10-06', data_vencimento: '2026-10-20', categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101,
        tabela_preco_id: Number(tabela.id), itens } } })
      assert.equal(r.status, 201, JSON.stringify(r.data))
      return (await db.query('SELECT valor_unitario::float8 AS unitario, preco_tabela::float8 AS tabela FROM erp.vendas_itens WHERE venda_id = $1 ORDER BY id', [r.data.record.id])).rows
    }
    const esperado = Math.round(produto.preco * 0.9 * 100) / 100
    // Venda de um tipo só (VD-26): uma de produto e outra de serviço.
    const [p] = await venda('tabela-auto-1', [{ tipo: 'produto', item_id: Number(produto.id), quantidade: 1 }])
    const [s] = await venda('tabela-auto-1s', [{ tipo: 'servico', item_id: Number(servico.id), quantidade: 1 }])
    assert.equal(centavos(p.unitario), centavos(esperado), 'produto: cadastro −10%')
    assert.equal(centavos(p.tabela), centavos(esperado), 'preço de tabela gravado no item')
    assert.equal(centavos(s.unitario), centavos(servico.preco), 'serviço: tabela só de produtos não se aplica')
    assert.equal(s.tabela, null)

    // Produto cadastrado depois também entra (todos os itens).
    const novo = await call('/api/erp/produtos', { method: 'POST', body: { values: { nome: 'Produto novo da tabela', sku: 'AUTO-NOVO', preco: 200, unidade_medida: 'UN', categoria: '' } } })
    assert.ok([200, 201].includes(novo.status), JSON.stringify(novo.data))
    const novoId = Number((await db.query("SELECT id FROM erp.produtos WHERE sku = 'AUTO-NOVO'")).rows[0].id)
    const [n] = await venda('tabela-auto-2', [{ tipo: 'produto', item_id: novoId, quantidade: 1 }])
    assert.equal(centavos(n.unitario), 18000, '200 − 10% = 180')

    // Arredondamento para terminar em ,90 e PATCH sem os campos da regra mantém a regra.
    const versao = async () => Number((await db.query('SELECT versao FROM erp.tabelas_preco WHERE id = $1', [tabela.id])).rows[0].versao)
    const somar = await call(`/api/erp/tabelas-preco/${tabela.id}`, { method: 'PATCH', body: { expectedVersion: await versao(), values: {
      nome: 'Atacado automático', ajuste_operacao: 'somar', ajuste_tipo: 'valor', ajuste_valor: 7.25, arredondamento: 'final_90' } } })
    assert.equal(somar.status, 200, JSON.stringify(somar.data))
    const [r] = await venda('tabela-auto-3', [{ tipo: 'produto', item_id: novoId, quantidade: 1 }])
    assert.equal(centavos(r.unitario), 20690, '200 + 7,25 = 207,25 → final ,90 mais próximo: 206,90')
    const semRegra = await call(`/api/erp/tabelas-preco/${tabela.id}`, { method: 'PATCH', body: { expectedVersion: await versao(), values: { nome: 'Atacado automático (renomeada)' } } })
    assert.equal(semRegra.status, 200, JSON.stringify(semRegra.data))
    assert.deepEqual([semRegra.data.record.metodo_ajuste, semRegra.data.record.ajuste_operacao, Number(semRegra.data.record.ajuste_valor), semRegra.data.record.arredondamento],
      ['automatico', 'somar', 7.25, 'final_90'], 'regra mantida')
    // Itens escolhidos: só eles seguem a regra.
    const escolhidos = await call('/api/erp/tabelas-preco', { method: 'POST', body: { values: {
      nome: 'Escolhidos', tipo_itens: 'produtos', metodo_ajuste: 'automatico', ajuste_operacao: 'subtrair', ajuste_tipo: 'valor', ajuste_valor: 50, itens: [{ tipo: 'produto', item_id: novoId, preco: 150 }] } } })
    assert.equal(escolhidos.status, 201, JSON.stringify(escolhidos.data))
    const vendaEscolhidos = await call('/api/erp/vendas', { method: 'POST', headers: { 'Idempotency-Key': 'tabela-auto-4' }, body: { values: {
      cliente_id: 303, data_venda: '2026-10-06', data_vencimento: '2026-10-20', categoria_id: 102, conta_financeira_id: 101, local_estoque_id: 101,
      tabela_preco_id: Number(escolhidos.data.record.id), itens: [{ tipo: 'produto', item_id: novoId, quantidade: 1 }, { tipo: 'produto', item_id: Number(produto.id), quantidade: 1 }] } } })
    assert.equal(vendaEscolhidos.status, 201, JSON.stringify(vendaEscolhidos.data))
    const itens = (await db.query('SELECT valor_unitario::float8 AS unitario FROM erp.vendas_itens WHERE venda_id = $1 ORDER BY id', [vendaEscolhidos.data.record.id])).rows
    assert.deepEqual(itens.map(i => centavos(i.unitario)), [15000, centavos(produto.preco)], 'escolhido: 200 − 50; fora da lista: cadastro')
    return { produto: esperado, novo: 180, arredondado: 206.9 }
  })
}
