// Cartões de contas a receber e a pagar (valor e quantidade). Cada cartão tem que bater exatamente com as linhas
// que ele filtra, não pode mudar quando outro cartão ou situação é escolhido, e não some quando o filtro não acha nada.
const CARTOES = ['vencidos', 'hoje', 'a_vencer', 'quitados', 'previsoes', 'todos']
const centavos = v => Math.round(Number(v) * 100)

export async function cartoesFinanceiros({ check, call, db, assert }) {
  const hoje = (await db.query("SELECT erp.hoje()::text AS d")).rows[0]?.d ?? new Date().toISOString().slice(0, 10)
  const dia = n => { const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

  await check('Cartões de contas a receber e a pagar: valor e quantidade iguais às linhas que cada um filtra, fixos ao trocar de cartão e presentes sem resultado', async () => {
    const criada = await call('/api/erp/contas-a-pagar', { method: 'POST', headers: { 'Idempotency-Key': 'cartoes-1' }, body: { values: {
      fornecedor_id: 101, descricao: 'Cartões', numero_documento: 'CARTOES', valor_total: 600, data_competencia: hoje, data_emissao: hoje,
      categoria_id: 101, conta_financeira_id: 101,
      parcelas: [{ data_vencimento: dia(-5), valor: 100 }, { data_vencimento: hoje, valor: 200 }, { data_vencimento: dia(20), valor: 300 }] } } })
    assert.ok([200, 201].includes(criada.status), JSON.stringify(criada.data))

    const resultado = {}
    for (const lado of ['contas-a-receber', 'contas-a-pagar']) {
      const base = `/api/erp/${lado}?pageSize=100`
      const geral = (await call(base)).data
      assert.ok(geral.kpis, `${lado}: a lista traz os cartões`)
      for (const cartao of CARTOES) {
        const linhas = []
        for (let page = 1; ; page++) {
          const r = (await call(`${base}&filter.kpi=${cartao}&page=${page}`)).data
          assert.deepEqual(r.kpis, geral.kpis, `${lado}/${cartao}: escolher o cartão não muda os números`)
          linhas.push(...r.records)
          if (linhas.length >= r.total || r.records.length === 0) { assert.equal(r.total, geral.kpis[cartao].quantidade, `${lado}/${cartao}: total da lista`); break }
        }
        assert.equal(linhas.length, geral.kpis[cartao].quantidade, `${lado}/${cartao}: quantidade`)
        const campo = r => cartao === 'quitados' ? r.valor_pago : cartao === 'todos' ? (['cancelado', 'renegociado'].includes(r.status) || r.tipo_lancamento === 'previsao' ? 0 : r.valor) : r.saldo
        assert.equal(linhas.reduce((s, r) => s + centavos(campo(r)), 0), centavos(geral.kpis[cartao].valor), `${lado}/${cartao}: valor`)
        if (cartao === 'vencidos') assert.ok(linhas.every(r => r.status === 'vencido' && r.vencimento < hoje))
        if (['vencidos', 'hoje', 'a_vencer'].includes(cartao)) assert.ok(linhas.every(r => r.tipo_lancamento !== 'previsao'))
        if (cartao === 'previsoes') assert.ok(linhas.every(r => r.tipo_lancamento === 'previsao'))
        if (cartao === 'hoje') assert.ok(linhas.every(r => r.vencimento === hoje && !['pago', 'cancelado', 'renegociado'].includes(r.status)))
        if (cartao === 'a_vencer') assert.ok(linhas.every(r => r.vencimento > hoje && !['pago', 'cancelado', 'renegociado'].includes(r.status)))
      }
      const k = geral.kpis
      assert.equal(k.todos.quantidade, geral.total, `${lado}: "todos" é a lista inteira`)
      const semResultado = (await call(`${base}&filter.status=nao-existe`)).data
      assert.equal(semResultado.records.length, 0); assert.equal(semResultado.total, 0)
      assert.deepEqual(semResultado.kpis, k, `${lado}: filtro sem resultado não zera os cartões`)
      const foraDaPagina = (await call(`${base}&page=999`)).data
      assert.equal(foraDaPagina.total, geral.total, `${lado}: página fora do intervalo mantém o total`)
      const busca = (await call(`${base}&query=zzz-nada`)).data
      assert.equal(busca.kpis.todos.quantidade, 0, `${lado}: a busca de cima vale para os cartões`)
      resultado[lado] = Object.fromEntries(CARTOES.map(c => [c, `${k[c].quantidade} / ${k[c].valor}`]))
    }
    const pagar = (await call('/api/erp/contas-a-pagar?pageSize=100&query=CARTOES')).data.kpis
    assert.deepEqual([pagar.vencidos, pagar.hoje, pagar.a_vencer], [{ valor: 100, quantidade: 1 }, { valor: 200, quantidade: 1 }, { valor: 300, quantidade: 1 }],
      'uma parcela em cada cartão: vencida, de hoje e a vencer')
    return resultado
  })
}

// Vendas e orçamentos na mesma lista: os cartões (Em aberto, Aprovados/Confirmados, Cancelados, Total) batem com as
// linhas de cada um, em cada tipo de negociação, e os filtros de cima (tipo de venda, tipo de item, período) valem para tudo.
const CARTOES_VENDA = ['em_aberto', 'confirmados', 'cancelados', 'todos']
const etapa = r => r.status === 'cancelada' || (r.tipo_documento === 'orcamento' && ['cancelado', 'recusado'].includes(r.situacao)) ? 'cancelados'
  : (r.tipo_documento !== 'orcamento' && r.status === 'confirmada') || (r.tipo_documento === 'orcamento' && ['aprovado', 'convertido'].includes(r.situacao)) ? 'confirmados' : 'em_aberto'

export async function cartoesVendas({ check, call, db, assert }) {
  await check('Vendas e orçamentos numa lista: cartões iguais às linhas em cada tipo de negociação; tipo de venda, tipo de item e período filtram', async () => {
    const todas = async url => { const out = []; let r; for (let page = 1; ; page++) { r = (await call(`${url}&page=${page}`)).data; out.push(...r.records); if (out.length >= r.total || !r.records.length) return { linhas: out, r } } }
    const resumo = {}
    for (const tipo of ['', 'venda', 'orcamento']) {
      const base = `/api/erp/vendas?pageSize=100${tipo ? `&filter.tipo_documento=${tipo}` : ''}`
      const geral = (await call(base)).data
      assert.ok(geral.kpis, 'a lista traz os cartões')
      const { linhas: tudo } = await todas(base)
      if (tipo === 'venda') assert.ok(tudo.every(r => r.tipo_documento !== 'orcamento'))
      if (tipo === 'orcamento') assert.ok(tudo.every(r => r.tipo_documento === 'orcamento'))
      if (!tipo) assert.ok(new Set(tudo.map(r => r.tipo_documento)).has('orcamento') && tudo.some(r => r.tipo_documento !== 'orcamento'), 'Todos traz vendas e orçamentos')
      for (const cartao of CARTOES_VENDA) {
        const { linhas, r } = await todas(`${base}${cartao === 'todos' ? '' : `&filter.kpi=${cartao}`}`)
        assert.deepEqual(r.kpis, geral.kpis, `${tipo || 'todos'}/${cartao}: escolher o cartão não muda os números`)
        assert.equal(linhas.length, geral.kpis[cartao].quantidade, `${tipo || 'todos'}/${cartao}: quantidade`)
        const soma = linhas.reduce((s, l) => s + (cartao === 'todos' && etapa(l) === 'cancelados' ? 0 : centavos(l.total)), 0)
        assert.equal(soma, centavos(geral.kpis[cartao].valor), `${tipo || 'todos'}/${cartao}: valor`)
        if (cartao !== 'todos') assert.ok(linhas.every(l => etapa(l) === cartao), `${tipo || 'todos'}/${cartao}: só linhas desse cartão`)
      }
      const k = geral.kpis
      assert.equal(k.em_aberto.quantidade + k.confirmados.quantidade + k.cancelados.quantidade, k.todos.quantidade, 'cada documento está em um cartão só')
      resumo[tipo || 'todos'] = Object.fromEntries(CARTOES_VENDA.map(c => [c, `${k[c].quantidade} / ${k[c].valor}`]))
    }
    const contratos = Number((await db.query("SELECT count(*)::int n FROM erp.vendas WHERE empresa_id=1 AND excluido_em IS NULL AND origem='contrato'")).rows[0].n)
    const { linhas: recorrentes } = await todas('/api/erp/vendas?pageSize=100&filter.tipo_venda=recorrente')
    assert.equal(recorrentes.length, contratos, 'recorrente = vendas geradas por contrato')
    assert.ok(recorrentes.every(r => r.tipo_venda === 'recorrente'))
    const { linhas: ambas } = await todas('/api/erp/vendas?pageSize=100&filter.tipo_venda=avulsa,recorrente')
    const { linhas: semFiltro } = await todas('/api/erp/vendas?pageSize=100')
    assert.equal(ambas.length, semFiltro.length, 'avulsa + recorrente = todas')
    const servico = Number((await db.query("SELECT count(DISTINCT v.id)::int n FROM erp.vendas v JOIN erp.vendas_itens i ON i.venda_id=v.id AND i.excluido_em IS NULL WHERE v.empresa_id=1 AND v.excluido_em IS NULL AND i.servico_id IS NOT NULL")).rows[0].n)
    assert.equal((await call('/api/erp/vendas?pageSize=10&filter.tipo_item=servico')).data.total, servico, 'tipo de item: serviço')
    const [{ d }] = (await db.query("SELECT min(data_venda)::text d FROM erp.vendas WHERE empresa_id=1 AND excluido_em IS NULL")).rows
    const noDia = Number((await db.query('SELECT count(*)::int n FROM erp.vendas WHERE empresa_id=1 AND excluido_em IS NULL AND data_venda=$1', [d])).rows[0].n)
    const periodo = (await call(`/api/erp/vendas?pageSize=10&filter.data_inicio=${d}&filter.data_fim=${d}`)).data
    assert.equal(periodo.total, noDia, 'período'); assert.equal(periodo.kpis.todos.quantidade, noDia, 'os cartões seguem o período')
    const vazio = (await call('/api/erp/vendas?pageSize=10&filter.data_inicio=1990-01-01&filter.data_fim=1990-01-31')).data
    assert.equal(vazio.total, 0); assert.equal(vazio.records.length, 0); assert.equal(vazio.kpis.todos.quantidade, 0)
    return resumo
  })
}

// OS, contratos, compras, estoque e cadastros: cada cartão bate com as linhas que ele filtra (quantidade e valor),
// os números não mudam ao escolher um cartão e não somem quando a situação escolhida não acha nada.
const LISTAS = [
  { nome: 'ordens de serviço', url: (q, page) => `/api/erp/ordens-servico?por_pagina=100&pagina=${page}${q.kpi ? `&kpi=${q.kpi}` : ''}${q.status ? `&status=${q.status}` : ''}`,
    cartoes: ['em_aberto', 'em_execucao', 'atrasadas', 'concluidas', 'todos'], valor: (r, c) => c === 'todos' && r.status === 'cancelada' ? 0 : r.total },
  { nome: 'contratos', url: (q, page) => `/api/erp/operacoes/contratos?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['encerrados', 'terminando', 'ativos', 'todos'], valor: (r, c) => c === 'todos' && ['encerrado', 'cancelado'].includes(r.status) ? 0 : r.valor_mensal },
  { nome: 'compras', url: (q, page) => `/api/erp/compras?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['cotacao', 'pedido_recorrente', 'pedido_compra', 'compra', 'cancelada', 'todos'], valor: r => r.total },
  { nome: 'estoque', url: (q, page) => `/api/erp/operacoes/posicao-estoque?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}`,
    cartoes: ['disponivel', 'reservado', 'esgotado', 'todos'], valor: r => r.valor_estoque },
  { nome: 'movimentações', url: (q, page) => `/api/erp/operacoes/movimentacoes?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}`,
    cartoes: ['entradas', 'saidas', 'transferencias', 'ajustes', 'todos'], valor: r => r.quantidade },
  ...['clientes', 'fornecedores'].map(id => ({ nome: id, url: (q, page) => `/api/erp/${id}?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['ativos', 'inativos', 'todos'], valor: () => 0 })),
  { nome: 'transportadoras', url: (q, page) => `/api/erp/transportadoras?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['ativos', 'inativos', 'todos'], valor: () => 0 },
  { nome: 'centros de custo', url: (q, page) => `/api/erp/centros-custo?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['ativos', 'inativos', 'todos'], valor: () => 0 },
  { nome: 'notas de serviço', url: (q, page) => `/api/erp/notas-servico?por_pagina=50&pagina=${page}${q.kpi ? `&kpi=${q.kpi}` : ''}`,
    cartoes: ['rascunhos', 'transmissao', 'falhas', 'canceladas', 'emitidas', 'todos'], valor: (r, c) => c === 'todos' && ['cancelada', 'denegada'].includes(r.status) ? 0 : r.valor_total },
  { nome: 'extrato', url: (q, page) => `/api/erp/extrato?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}`,
    cartoes: ['receitas_abertas', 'receitas_realizadas', 'despesas_abertas', 'despesas_realizadas', 'todos'],
    valor: (r, c) => c === 'todos' ? r.valor : c.endsWith('_abertas') ? r.saldo_aberto : r.realizado },
  ...['produtos', 'servicos'].map(id => ({ nome: id, url: (q, page) => `/api/erp/${id}?pageSize=100&page=${page}${q.kpi ? `&filter.kpi=${q.kpi}` : ''}${q.status ? `&filter.status=${q.status}` : ''}`,
    cartoes: ['ativos', 'inativos', 'todos'], valor: () => 0 })),
]

export async function cartoesListas({ check, call, assert }) {
  await check('OS, contratos, compras, estoque e cadastros: cartões iguais às linhas de cada um, fixos ao trocar de cartão e presentes sem resultado', async () => {
    // Cadastros novos: uma transportadora e dois centros de custo (um inativado pela edição).
    const transportadora = await call('/api/erp/transportadoras', { method: 'POST', body: { values: { nome: 'Transportes Teste', tipo: 'PJ', status: 'ativo' } } })
    assert.equal(transportadora.status, 201, JSON.stringify(transportadora.data))
    const centro = await call('/api/erp/centros-custo', { method: 'POST', body: { values: { nome: 'Centro Teste', codigo: 'CT-1' } } })
    assert.equal(centro.status, 201, JSON.stringify(centro.data))
    const outro = await call('/api/erp/centros-custo', { method: 'POST', body: { values: { nome: 'Centro Inativo' } } })
    assert.equal((await call(`/api/erp/centros-custo/${outro.data.id}`, { method: 'PATCH', body: { values: { nome: 'Centro Inativo', status: 'inativo' } } })).status, 200)
    assert.equal((await call('/api/erp/centros-custo', { method: 'POST', body: { values: { nome: '' } } })).status, 422, 'nome obrigatório')
    const centros = (await call('/api/erp/centros-custo?pageSize=100')).data
    assert.ok(centros.records.some(r => r.nome === 'Centro Inativo' && r.status === 'inativo') && centros.records.some(r => r.codigo === 'CT-1'))
    // Extrato: o saldo de cada linha é o anterior mais o valor da linha (receita soma, despesa subtrai).
    const extratoPagina = (await call('/api/erp/extrato?pageSize=100')).data, extrato = extratoPagina.records
    assert.ok(extratoPagina.total <= 100, 'a conferência do saldo usa a lista inteira numa página')
    extrato.reduce((anterior, linha) => { assert.equal(centavos(linha.saldo), centavos(anterior + linha.valor), 'saldo acumulado'); return linha.saldo }, 0)
    const resumo = {}
    for (const lista of LISTAS) {
      const ler = async q => { const out = []; let r; for (let page = 1; ; page++) { r = await call(lista.url(q, page)); assert.equal(r.status, 200, `${lista.nome}: ${JSON.stringify(r.data).slice(0, 300)}`); out.push(...r.data.records); if (out.length >= r.data.total || !r.data.records.length) return { linhas: out, d: r.data } } }
      const { d: geral } = await ler({})
      assert.ok(geral.kpis, `${lista.nome}: a lista traz os cartões`)
      for (const cartao of lista.cartoes) {
        const { linhas, d } = await ler(cartao === 'todos' ? {} : { kpi: cartao })
        assert.deepEqual(d.kpis, geral.kpis, `${lista.nome}/${cartao}: escolher o cartão não muda os números`)
        assert.equal(linhas.length, geral.kpis[cartao].quantidade, `${lista.nome}/${cartao}: quantidade`)
        assert.equal(linhas.reduce((s, l) => s + centavos(lista.valor(l, cartao)), 0), centavos(geral.kpis[cartao].valor), `${lista.nome}/${cartao}: valor`)
      }
      assert.equal(geral.kpis.todos.quantidade, geral.total, `${lista.nome}: "todos" é a lista inteira`)
      if (['estoque', 'movimentações'].includes(lista.nome)) { /* sem filtro de situação */ }
      else if (['extrato', 'notas de serviço'].includes(lista.nome)) { /* sem situação livre (a de notas é uma lista fechada) */ }
      else if (['clientes', 'fornecedores', 'produtos', 'servicos', 'transportadoras', 'centros de custo'].includes(lista.nome)) {
        // Cadastros só aceitam ativo/inativo na situação: "inativo" mostra os inativos, sem mudar os cartões.
        const { linhas, d } = await ler({ status: 'inativo' })
        assert.equal(linhas.length, geral.kpis.inativos.quantidade); assert.deepEqual(d.kpis, geral.kpis, `${lista.nome}: situação não muda os cartões`)
      } else {
        const { linhas, d } = await ler({ status: 'nao-existe' })
        assert.equal(linhas.length, 0, lista.nome); assert.deepEqual(d.kpis, geral.kpis, `${lista.nome}: situação sem resultado não zera os cartões`)
      }
      resumo[lista.nome] = Object.fromEntries(lista.cartoes.map(c => [c, geral.kpis[c].quantidade]))
    }
    assert.ok(Object.values(resumo).some(r => Object.entries(r).some(([c, n]) => c !== 'todos' && n > 0)), 'há dados em algum cartão')
    // Movimentações: tipo e período filtram (sem cartões).
    const todas = (await call('/api/erp/operacoes/movimentacoes?pageSize=100')).data
    const entradas = (await call('/api/erp/operacoes/movimentacoes?pageSize=100&filter.tipo=entrada')).data
    assert.ok(entradas.records.every(r => r.tipo === 'entrada'), 'só entradas')
    if (todas.total <= todas.records.length) assert.equal(entradas.total, todas.records.filter(r => r.tipo === 'entrada').length, 'quantidade de entradas')
    const vazio = (await call('/api/erp/operacoes/movimentacoes?pageSize=10&filter.data_inicio=1990-01-01&filter.data_fim=1990-01-31')).data
    assert.equal(vazio.total, 0, 'período sem movimentos')
    return resumo
  })
}

// Devoluções (cartões por tratamento) e os filtros novos de "Mais filtros": faixa de valor, data de cadastro e recorrência.
export async function cartoesDevolucoesEFiltros({ check, call, assert }) {
  await check('Devoluções: cartões por tratamento iguais às linhas; filtros de valor, data de cadastro e recorrência', async () => {
    const geral = (await call('/api/erp/devolucoes?pageSize=100')).data
    assert.ok(geral.kpis && !geral.hasMore, 'a conferência usa a lista inteira numa página')
    const tratamento = { abatimento: 'abater', credito: 'credito', reembolso: 'reembolso' }
    for (const cartao of ['abatimento', 'credito', 'reembolso', 'todos']) {
      const d = (await call(`/api/erp/devolucoes?pageSize=100${cartao === 'todos' ? '' : `&kpi=${cartao}`}`)).data
      assert.deepEqual(d.kpis, geral.kpis, `devoluções/${cartao}: escolher o cartão não muda os números`)
      assert.equal(d.records.length, geral.kpis[cartao].quantidade, `devoluções/${cartao}: quantidade`)
      if (cartao !== 'todos') assert.ok(d.records.every(r => r.tratamento === tratamento[cartao]), `devoluções/${cartao}: tratamento`)
      assert.equal(d.records.reduce((s, r) => s + centavos(r.valor_total), 0), centavos(geral.kpis[cartao].valor), `devoluções/${cartao}: valor`)
    }
    assert.ok(geral.kpis.todos.quantidade > 0, 'há devoluções')
    const comCredito = (await call('/api/erp/devolucoes?pageSize=100&com_credito=1')).data
    assert.deepEqual(comCredito.kpis, geral.kpis, '"com crédito" vale só para a tabela')

    // Contas a pagar "CARTOES": parcelas de 100, 200 e 300 criadas hoje, sem recorrência.
    const pagar = async extra => (await call(`/api/erp/contas-a-pagar?pageSize=100&query=CARTOES${extra}`)).data
    assert.equal((await pagar('')).total, 3)
    assert.equal((await pagar('&filter.faixa_valor=ate_100')).total, 0, 'até 100 exclui 100')
    assert.equal((await pagar('&filter.faixa_valor=100_1000')).total, 3, 'de 100 a 1.000')
    assert.equal((await pagar('&filter.faixa_valor=ate_100,acima_10000')).total, 0, 'faixas somam com OU')
    assert.equal((await pagar('&filter.data_cadastro=hoje')).total, 3, 'cadastradas hoje')
    assert.equal((await pagar('&filter.recorrencia=recorrente')).total, 0, 'nenhuma recorrente')
    assert.equal((await pagar('&filter.recorrencia=unica')).total, 3, 'todas únicas')
    assert.equal((await pagar('&filter.recorrencia=unica,recorrente')).total, 3, 'as duas juntas não filtram')
    const k = (await pagar('&filter.faixa_valor=ate_100')).kpis
    assert.equal(k.todos.quantidade, 0, 'o filtro de valor vale também para os cartões')

    // Vendas, compras, produtos e serviços: cada linha dentro da faixa escolhida.
    const dentro = (valor, min, max) => (min == null || valor >= min) && (max == null || valor < max)
    for (const [url, campo] of [['/api/erp/vendas?pageSize=100&filter.tipo_documento=todos', 'total'], ['/api/erp/compras?pageSize=100', 'total'], ['/api/erp/produtos?pageSize=100', 'preco'], ['/api/erp/servicos?pageSize=100', 'preco']]) {
      const todas = (await call(url)).data
      const faixa = (await call(`${url}&filter.faixa_valor=100_1000`)).data
      assert.equal(faixa.records.filter(r => !r.__vazio).length, faixa.total, url)
      assert.ok(faixa.records.every(r => dentro(Number(r[campo]), 100, 1000)), `${url}: só valores de 100 a 1.000`)
      if (todas.total <= todas.records.length) assert.equal(faixa.total, todas.records.filter(r => dentro(Number(r[campo]), 100, 1000)).length, `${url}: quantidade na faixa`)
      const hoje = (await call(`${url}&filter.data_cadastro=hoje`)).data
      assert.equal(hoje.total, todas.total, `${url}: tudo foi cadastrado hoje no teste`)
    }
    const clientes = (await call('/api/erp/clientes?pageSize=100')).data
    assert.equal((await call('/api/erp/clientes?pageSize=100&filter.data_cadastro=hoje')).data.total, clientes.total, 'clientes cadastrados hoje')
    return { devolucoes: Object.fromEntries(Object.entries(geral.kpis).map(([c, v]) => [c, v.quantidade])) }
  })
}
