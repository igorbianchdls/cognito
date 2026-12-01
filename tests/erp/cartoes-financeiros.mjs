// Cartões de contas a receber e a pagar (valor e quantidade). Cada cartão tem que bater exatamente com as linhas
// que ele filtra, não pode mudar quando outro cartão ou situação é escolhido, e não some quando o filtro não acha nada.
const CARTOES = ['vencidos', 'hoje', 'a_vencer', 'quitados', 'todos']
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
        const campo = r => cartao === 'quitados' ? r.valor_pago : cartao === 'todos' ? (['cancelado', 'renegociado'].includes(r.status) ? 0 : r.valor) : r.saldo
        assert.equal(linhas.reduce((s, r) => s + centavos(campo(r)), 0), centavos(geral.kpis[cartao].valor), `${lado}/${cartao}: valor`)
        if (cartao === 'vencidos') assert.ok(linhas.every(r => r.status === 'vencido' && r.vencimento < hoje))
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
