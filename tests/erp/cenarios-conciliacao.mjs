// Cenários do extrato, da conciliação e do fluxo de caixa (auditoria de 02/01/2027). Rodam dentro do
// tests/erp/api-http-smoke.mjs, pela API. Cada cenário cria a própria conta (ids 9001+), para não depender dos outros.
export async function cenariosConciliacao({ check, call, db, assert }) {
  const q = async (sql, params) => (await db.query(sql, params)).rows
  const post = (path, body, chave) => call(path, { method: 'POST', body, ...(chave ? { headers: { 'Idempotency-Key': chave } } : {}) })
  const ok = r => { assert.ok([200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.data).slice(0, 500)}`); return r.data }
  const recusa = (r, texto, status = 422) => { assert.equal(r.status, status, JSON.stringify(r.data).slice(0, 500)); assert.match(r.data.error.message, texto); return r.data.error }
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const dia = n => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
  // Primeiro dia do mês daqui a n meses.
  const mes = n => new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10)
  const fimMes = data => new Date(Date.UTC(Number(data.slice(0, 4)), Number(data.slice(5, 7)), 0)).toISOString().slice(0, 10)
  let contas = 9000, chaves = 0
  const chave = nome => `conciliacao-${nome}-${++chaves}`
  const conta = async (saldo = 0, tipo = 'banco') => { const id = ++contas; await q(`INSERT INTO erp.contas_financeiras(id,empresa_id,nome,tipo,saldo_inicial,data_saldo_inicial) VALUES(${id},1,'Conciliação ${id}','${tipo}',${saldo},'2026-01-01')`); return id }
  const pessoa = async nome => Number((await q(`INSERT INTO erp.entidades(empresa_id,nome,eh_cliente,eh_fornecedor) VALUES(1,$1,true,true) RETURNING id`, [nome]))[0].id)
  const categoria = async (nome, tipo = 'despesa') => Number((await q(`INSERT INTO erp.categorias(empresa_id,nome,tipo,dre_grupo_id) VALUES(1,$1,$2,(SELECT dre_grupo_id FROM erp.categorias WHERE id=101)) RETURNING id`, [nome, tipo]))[0].id)
  const titulo = async (lado, valor, data, contaId, extra = {}) => {
    const r = ok(await post(`/api/erp/titulos/${lado}`, { values: { ...(lado === 'pagar' ? { fornecedor_id: 101, categoria_id: 101 } : { cliente_id: 101, categoria_id: 102 }), descricao: `Conciliação ${chaves}`, valor_total: valor,
      data_competencia: data, data_emissao: data, conta_financeira_id: contaId, parcelas: [{ data_vencimento: data, valor }], ...extra } }, chave('titulo')))
    const id = Number(r.record.id)
    return { id, parcela: Number((await q(`SELECT id FROM erp.contas_${lado}_parcelas WHERE conta_${lado}_id=$1 AND excluido_em IS NULL ORDER BY numero_parcela`, [id]))[0].id) }
  }
  const baixar = async (lado, parcela, contaId, data, valor, extra = {}) => { ok(await post(`/api/erp/contas-${lado}-parcelas/${parcela}/baixar`, { values: { valor, conta_financeira_id: contaId, data_pagamento: data, ...extra } }, chave('baixa')))
    return Number((await q(`SELECT max(id) AS id FROM erp.pagamentos WHERE conta_${lado}_parcela_id=$1`, [parcela]))[0].id) }
  const pago = async (lado, valor, data, contaId, extra) => { const t = await titulo(lado, valor, data, contaId, extra); return { ...t, pagamento: await baixar(lado, t.parcela, contaId, data, valor) } }
  const ofx = (linhas, saldo) => `<OFX><BANKTRANLIST>${linhas.map(([f, d, v, m]) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${d.replaceAll('-', '')}<TRNAMT>${v}${f ? `<FITID>${f}` : ''}<MEMO>${m}</STMTTRN>`).join('')}</BANKTRANLIST>${saldo ? `<LEDGERBAL><BALAMT>${saldo[0]}<DTASOF>${saldo[1].replaceAll('-', '')}</LEDGERBAL>` : ''}</OFX>`
  const importar = (contaId, content, extra = {}) => post('/api/erp/bancos/importar-ofx', { accountId: contaId, fileName: 'extrato.ofx', content, applyRules: false, ...extra })
  const csv = { format: 'csv', mapping: { coluna_data: 'Data', coluna_descricao: 'Hist', coluna_valor: 'Valor', coluna_saldo: 'Saldo', formato_data: 'dd/mm/aaaa', separador: ';' } }
  const extrato = contaId => q(`SELECT id::int, tipo, valor::float8 AS valor, descricao, status FROM erp.transacoes_bancarias WHERE conta_financeira_id=$1 AND excluido_em IS NULL ORDER BY id`, [contaId])
  const conciliar = (linha, values, identificacao) => post('/api/erp/operacoes/conciliar-transacao', { values: { transacao_bancaria_id: linha.id, ...values } }, identificacao || chave('conciliar'))
  const desfazer = linha => post(`/api/erp/conciliacao/transacoes/${linha.id}/desfazer`, {})
  const ignorar = (linha, ignored) => post(`/api/erp/conciliacao/transacoes/${linha.id}/ignorar`, { ignored })
  const sugestoes = async contaId => ok(await call('/api/erp/conciliacao/sugestoes')).records.filter(s => Number(s.conta_financeira_id) === contaId)
  const regra = async (texto, contaId) => ok(await post('/api/erp/conciliacao/lancamentos', { values: { descricao_contem: texto, tipo_transacao: 'debito', categoria_id: 101, entidade_id: 101, conta_financeira_id: contaId } }))

  await check('Cenário 65 — OFX: linhas iguais sem identificação entram todas, e importar de novo não duplica', async () => {
    const c = await conta()
    const linhas = [['', '2026-08-03', '-12.50', 'TARIFA PIX'], ['', '2026-08-03', '-12.50', 'TARIFA PIX'], ['R1', '2026-08-04', '50.00', 'PIX JOAO'], ['R1', '2026-08-04', '70.00', 'PIX MARIA']]
    assert.equal(ok(await importar(c, ofx(linhas))).imported, 4)
    const de_novo = ok(await importar(c, ofx([...linhas, ['R9', '2026-08-05', '1.00', 'NOVA']])))
    assert.deepEqual([de_novo.imported, de_novo.ignored], [1, 4])
    assert.equal((await extrato(c)).length, 5)
  })

  await check('Cenário 66 — extrato de outra conta ou já importado em outro arquivo: pergunta antes; a importação pode ser desfeita', async () => {
    const c = await conta()
    await q(`UPDATE erp.contas_financeiras SET conta='11111-1', agencia='0001' WHERE id=$1`, [c])
    const arquivo = `<BANKACCTFROM><BANKID>341<ACCTID>99999</BANKACCTFROM>${ofx([['F1', '2026-08-03', '100.00', 'PIX A'], ['F2', '2026-08-04', '-30.00', 'BOLETO B']])}`
    const outra = await importar(c, arquivo)
    assert.deepEqual([outra.status, outra.data.error.code], [409, 'BANK_ACCOUNT_MISMATCH']); assert.equal((await extrato(c)).length, 0)
    assert.equal(ok(await importar(c, arquivo, { confirmAccount: true })).imported, 2)
    const texto = ['Data;Hist;Valor;Saldo', '03/08/2026;PIX A;100,00;100,00', '04/08/2026;BOLETO B;-30,00;70,00', '05/08/2026;NOVA;5,00;75,00'].join('\n')
    const repetido = await importar(c, texto, { ...csv, fileName: 'extrato.csv' })
    assert.deepEqual([repetido.status, repetido.data.error.code, repetido.data.error.details.parecidas], [409, 'STATEMENT_OVERLAP', 2])
    assert.equal(ok(await importar(c, texto, { ...csv, fileName: 'extrato.csv', lookalikes: 'skip' })).imported, 1)
    const [linha] = await extrato(c), p = await pago('receber', 100, '2026-08-03', c)
    ok(await conciliar(linha, { pagamento_id: p.pagamento }))
    const primeira = ok(await call(`/api/erp/bancos/importacoes?conta=${c}`)).records.at(-1)
    assert.deepEqual([primeira.linhas, primeira.conciliadas], [2, 1])
    const feito = ok(await post(`/api/erp/bancos/importacoes/${primeira.id}/desfazer`, {}))
    assert.deepEqual([feito.removidas, feito.mantidas], [1, 1])
    assert.deepEqual((await extrato(c)).map(x => x.descricao), ['PIX A', 'NOVA'])
    assert.equal(ok(await importar(c, arquivo, { confirmAccount: true })).imported, 1, 'o mesmo arquivo volta a entrar, só com o que falta')
  })

  await check('Cenário 67 — regra automática não lança de novo a despesa que já foi paga', async () => {
    const c = await conta(1000)
    await pago('pagar', 300, '2026-08-05', c)
    await regra('ALUGUEL CONC', c)
    const r = ok(await importar(c, ofx([['F1', '2026-08-05', '-300.00', 'DEB ALUGUEL CONC'], ['F2', '2026-09-20', '-15.00', 'ALUGUEL CONC TAXA']]), { applyRules: true }))
    assert.deepEqual([r.regras.lancadas, r.regras.para_conciliar.length], [1, 1])
    assert.deepEqual((await q('SELECT valor::float8 AS v FROM erp.pagamentos WHERE conta_financeira_id=$1 ORDER BY id', [c])).map(x => x.v), [300, 15])
  })

  await check('Cenário 68 — saldo do extrato: CSV do mais novo para o mais antigo e conta zerada', async () => {
    const saldo = async linhas => { const c = await conta(); ok(await importar(c, ['Data;Hist;Valor;Saldo', ...linhas].join('\n'), csv)); return (await q('SELECT saldo_extrato::float8 AS s, saldo_extrato_data::text AS d FROM erp.importacoes_bancarias WHERE conta_financeira_id=$1', [c]))[0] }
    assert.deepEqual(await saldo(['05/08/2026;C;10,00;160,00', '04/08/2026;B;50,00;150,00', '03/08/2026;A;100,00;100,00']), { s: 160, d: '2026-08-05' })
    assert.deepEqual(await saldo(['03/08/2026;A;100,00;100,00', '05/08/2026;Saque;-100,00;0,00']), { s: 0, d: '2026-08-05' })
  })

  await check('Cenário 69 — um crédito do banco concilia com três repasses do cartão, e um depósito com vários recebimentos', async () => {
    const maquina = await conta(0, 'maquininha'), banco = await conta(), taxa = await categoria('Taxa Conciliação')
    const forma = ok(await post('/api/erp/financeiro/formas-pagamento', { values: { nome: 'Cartão Conciliação', tipo: 'cartao_credito', taxa_percentual: 2, prazo_repasse_dias: 1, repasse: 'unico', conta_maquininha_id: maquina, conta_destino_id: banco, categoria_taxa_id: taxa, adquirente_id: 101 } }))
    for (const valor of [100, 200, 300]) { const t = await titulo('receber', valor, '2026-08-05', banco); ok(await post(`/api/erp/contas-receber-parcelas/${t.parcela}/baixar`, { values: { valor, metodo_pagamento_id: Number(forma.id ?? forma.record.id), conta_financeira_id: banco, data_pagamento: '2026-08-05' } }, chave('cartao'))) }
    ok(await importar(banco, ofx([['F1', '2026-08-06', '587.50', 'CIELO']])))
    const [linha] = await extrato(banco), [s] = await sugestoes(banco)
    assert.deepEqual([s.tipo, s.movimentos.length, s.valor_disponivel], ['repasses', 3, 588])
    const catalogo = ok(await call(`/api/erp/operacoes/catalogos?resource=conciliacao-bancaria&source=payments&transactionId=${linha.id}&repasses=1`)).records
    assert.equal(catalogo.reduce((soma, x) => soma + x.valor, 0), 588, 'a escolha manual também traz os repasses')
    ok(await conciliar(linha, { movimentos: s.movimentos.map(m => m.referencia) }))
    const repasses = () => q(`SELECT status, count(*)::int AS n, sum(valor)::float8 AS v FROM erp.transferencias_financeiras WHERE conta_destino_id=$1 GROUP BY 1`, [banco])
    assert.deepEqual(await repasses(), [{ status: 'concluida', n: 3, v: 587.5 }])
    ok(await desfazer(linha)); assert.deepEqual(await repasses(), [{ status: 'pendente', n: 3, v: 588 }])

    const c = await conta(), a = await pago('receber', 40, '2026-08-05', c), b = await pago('receber', 60, '2026-08-05', c), d = await pago('receber', 5, '2026-08-05', c)
    ok(await importar(c, ofx([['F1', '2026-08-05', '100.00', 'DEPOSITO']])))
    const [deposito] = await extrato(c)
    recusa(await conciliar(deposito, { movimentos: [a, b, d].map(x => String(x.pagamento)) }), /somam/)
    ok(await conciliar(deposito, { movimentos: [a, b].map(x => String(x.pagamento)) }))
    assert.equal((await extrato(c))[0].status, 'conciliada')
  })

  await check('Cenário 70 — sugestão escolhe pelo nome do extrato, e a diferença de valor fecha como taxa', async () => {
    const c = await conta(), ana = await pessoa('Ana Beatriz Moreira'), bruno = await pessoa('Bruno Carvalho Lima')
    const doBruno = await pago('receber', 80, '2026-08-05', c, { cliente_id: bruno }), daAna = await pago('receber', 80, '2026-08-07', c, { cliente_id: ana })
    ok(await importar(c, ofx([['F1', '2026-08-05', '80.00', 'PIX RECEBIDO ANA BEATRIZ MOREIRA']])))
    const [s] = await sugestoes(c)
    assert.deepEqual([Number(s.pagamento_id), s.participante], [daAna.pagamento, 'Ana Beatriz Moreira'], `não é o do Bruno (${doBruno.pagamento}), de data mais próxima`)

    const d = await conta(), p = await pago('receber', 100, '2026-08-05', d)
    const tolerancia = values => post('/api/erp/conciliacao/regras', { nome: 'Cenário 70', conta_financeira_id: d, correspondencia_exata: true, correspondencia_aproximada: true, tolerancia_dias: 5, tolerancia_valor: 1, ...values })
    ok(await importar(d, ofx([['F1', '2026-08-05', '99.50', 'DEP']])))
    assert.equal((await sugestoes(d)).length, 0, 'sem tolerância não sugere')
    ok(await tolerancia({})); assert.equal((await sugestoes(d))[0].diferenca_valor, 0.5)
    ok(await tolerancia({ correspondencia_aproximada: false })); assert.equal((await sugestoes(d)).length, 0, 'aproximada desligada')
    const [linha] = await extrato(d), liquido = async () => (await q('SELECT taxa::float8 AS taxa, valor_liquido::float8 AS liquido, conciliado FROM erp.pagamentos WHERE conta_financeira_id=$1 AND estornado_em IS NULL AND estorno_de_pagamento_id IS NULL', [d]))
    recusa(await conciliar(linha, { pagamento_id: p.pagamento, diferenca_em: 'juros' }), /creditou menos/)
    ok(await conciliar(linha, { pagamento_id: p.pagamento, diferenca_em: 'taxa' }))
    assert.deepEqual(await liquido(), [{ taxa: 0.5, liquido: 99.5, conciliado: true }])
    ok(await desfazer(linha)); assert.deepEqual(await liquido(), [{ taxa: 0, liquido: 100, conciliado: false }])
  })

  await check('Cenário 71 — ignorar linha conciliada em parte é recusado, voltar a pendente funciona, repetir após desfazer é recusado e data distante avisa', async () => {
    const c = await conta(), p = await pago('receber', 40, '2026-01-05', c)
    ok(await importar(c, ofx([['F1', '2026-08-05', '100.00', 'DEP'], ['F2', '2026-08-06', '-9.00', 'X']])))
    const [linha, outra] = await extrato(c), identificacao = chave('repetida')
    assert.match(ok(await conciliar(linha, { pagamento_id: p.pagamento }, identificacao)).record.aviso, /dias de diferença/)
    recusa(await ignorar(linha, true), /./, 409)
    ok(await desfazer(linha))
    const repetida = await conciliar(linha, { pagamento_id: p.pagamento }, identificacao)
    assert.deepEqual([repetida.status, repetida.data.error?.code], [409, 'RECONCILIATION_UNDONE'])
    ok(await ignorar(outra, true)); assert.equal((await extrato(c))[1].status, 'ignorada')
    ok(await ignorar(outra, false)); assert.equal((await extrato(c))[1].status, 'pendente')
    const feitas = ok(await call('/api/erp/conciliacao/concluidas?page=1'))
    assert.ok(feitas.records.length <= 50 && feitas.total >= feitas.records.length)
  })

  await check('Cenário 72 — transferência errada pode ser cancelada; conciliada, só depois de desfazer', async () => {
    const a = await conta(500), b = await conta()
    ok(await post('/api/erp/operacoes/transferencias-financeiras', { values: { conta_origem_id: a, conta_destino_id: b, valor: 200, data: '2026-08-05', descricao: 'Errada' } }, chave('transferencia')))
    const [{ id }] = await q('SELECT max(id)::int AS id FROM erp.transferencias_financeiras WHERE conta_origem_id=$1', [a])
    const cancelar = () => post(`/api/erp/transferencias-financeiras/${id}/cancelar`, { motivo: 'Conta errada' })
    ok(await importar(a, ofx([['F1', '2026-08-05', '-200.00', 'TED']], ['300.00', '2026-08-05']))); const [linha] = await extrato(a)
    ok(await conciliar(linha, { transferencia_financeira_id: id }))
    recusa(await cancelar(), /conciliada/, 409)
    ok(await desfazer(linha)); ok(await cancelar())
    assert.equal((await q('SELECT status FROM erp.transferencias_financeiras WHERE id=$1', [id]))[0].status, 'cancelada')
    const conferencia = JSON.stringify(ok(await call(`/api/erp/conciliacao/lancamentos?saldo_conta=${a}`)))
    assert.match(conferencia, /"saldo_erp":500\b/, 'o dinheiro voltou')
    assert.equal(ok(await cancelar()).record.status, 'cancelada', 'repetir devolve o mesmo resultado')
  })

  await check('Cenário 73 — importar em mês fechado diz qual mês e o que fazer', async () => {
    const c = await conta()
    const fechado = ok(await post('/api/erp/fechamentos', { modulo: 'financeiro', periodo_inicio: '2026-03-01', periodo_fim: '2026-03-31' }))
    try { const e = recusa(await importar(c, ofx([['F1', '2026-03-07', '5.00', 'X'], ['F2', '2026-04-07', '5.00', 'Y']])), /fechado/, 409); assert.equal(e.code, 'PERIOD_CLOSED'); assert.match(e.message, /[Rr]eabr/) }
    finally { ok(await call('/api/erp/fechamentos', { method: 'PATCH', body: { id: Number(fechado.record.id), motivo: 'Fim do cenário' } })) }
  })

  await check('Cenário 74 — fluxo de caixa acumulado não muda com o mês inicial; renegociar não some com o que já foi recebido; ajuste aparece no detalhe da DRE', async () => {
    const c = await conta(1000)
    await titulo('receber', 7000, dia(35), c, { data_emissao: hoje, data_competencia: hoje })
    const acumulado = async inicio => ok(await call(`/api/erp/relatorios/fluxo-de-caixa?from=${inicio}&to=${fimMes(mes(3))}`)).records.at(-1).saldo_acumulado
    assert.equal(await acumulado(mes(3)), await acumulado(mes(0)))
    const t = await titulo('receber', 100, '2026-06-10', c); await baixar('receber', t.parcela, c, '2026-06-10', 40)
    const cartoes = async () => ok(await call(`/api/erp/extrato?filter.data_inicio=2026-06-01&filter.data_fim=2026-06-30&filter.conta_financeira_id=${c}`)).kpis
    const antes = await cartoes()
    const ajuste = await categoria('Ajuste Conciliação')
    ok(await post('/api/erp/financeiro/renegociar', { values: { lado: 'receber', entidade_id: 101, desconto: 20, encargos: 0, categoria_ajuste_id: ajuste, data_acordo: hoje, numero: 'AC-C74', motivo: 'Cenário 74', origens: [t.parcela], destinos: [{ data_vencimento: dia(30), valor: 40 }] } }, chave('acordo')))
    const depois = await cartoes()
    for (const k of [antes, depois]) assert.deepEqual(k.receitas_realizadas, { valor: 40, quantidade: 1 }, 'os R$ 40 recebidos continuam no extrato')
    const detalhe = ok(await call(`/api/erp/relatorios/dre?inicio=${hoje}&fim=${hoje}&categoria_id=${ajuste}`))
    assert.deepEqual([detalhe.total, Math.abs(Number(detalhe.soma))], [1, 20])
  })

  await check('Cenário 75 — fatura do cartão: excluir a conta a pagar ou reabrir solta as compras para fechar de novo', async () => {
    const cartao = ok(await post('/api/erp/cartoes-corporativos', { nome: 'Cartão Conciliação', emissor_id: 101, dia_fechamento: 10, dia_vencimento: 20, categoria_padrao_id: 101 })), id = Number(cartao.id ?? cartao.record?.id)
    ok(await post('/api/erp/cartoes-corporativos/lancamentos', { cartao_id: id, data: '2026-08-02', descricao: 'Papel', valor: 150, categoria_id: 101 }))
    const fechar = async () => ok(await post('/api/erp/cartoes-corporativos/faturas', { cartao_id: id, competencia: '2026-08' }))
    const fatura = async () => (await q(`SELECT id::int, conta_pagar_id::int AS conta FROM erp.cartoes_faturas WHERE cartao_id=$1 AND status<>'cancelada' ORDER BY id DESC LIMIT 1`, [id]))[0]
    const soltas = async () => (await q('SELECT count(*)::int AS n FROM erp.cartoes_lancamentos WHERE cartao_id=$1 AND fatura_id IS NULL AND excluido_em IS NULL', [id]))[0].n
    await fechar(); assert.equal(await soltas(), 0)
    const aberto = await call(`/api/erp/titulos/pagar/${(await fatura()).conta}`)
    ok(await call(`/api/erp/titulos/pagar/${(await fatura()).conta}`, { method: 'DELETE', body: { motivo: 'Fatura errada' }, headers: { 'If-Match': aberto.headers.get('etag') } }))
    assert.equal(await soltas(), 1)
    await fechar(); assert.equal(await soltas(), 0)
    ok(await post(`/api/erp/cartoes-corporativos/faturas/${(await fatura()).id}/reabrir`, {})); assert.equal(await soltas(), 1)
    await fechar()
  })

  await check('Cenário 76 — recorrência com fornecedor excluído não trava as outras e aparece como falha', async () => {
    const excluido = await pessoa('Fornecedor Cenário 76'), inicio = mes(-1)
    for (const fornecedor of [excluido, 101]) ok(await post('/api/erp/contas-a-pagar', { values: { fornecedor_id: fornecedor, descricao: `C76 ${fornecedor}`, valor_total: 10, categoria_id: 101, data_competencia: inicio, data_emissao: inicio, data_vencimento: inicio, repetir: true, recorrencia: { frequencia: 'mes', intervalo: 1, termino_tipo: 'indeterminado' } } }, chave('recorrencia')))
    await q('UPDATE erp.entidades SET excluido_em=now(), ativo=false WHERE id=$1', [excluido])
    const r = ok(await post('/api/erp/recorrencias/processar', { ate: hoje }))
    assert.ok(JSON.stringify(r).includes(`C76 ${excluido}`), JSON.stringify(r).slice(0, 500))
    const geradas = Object.fromEntries((await q(`SELECT descricao, count(*)::int AS n FROM erp.contas_pagar WHERE descricao LIKE 'C76 %' GROUP BY 1`)).map(x => [x.descricao, x.n]))
    assert.equal(geradas['C76 101'], 2); assert.equal(geradas[`C76 ${excluido}`], 1)
    await q("UPDATE erp.recorrencias_financeiras SET status='encerrada' WHERE descricao LIKE 'C76 %'").catch(() => undefined)
  })

  await check('Cenário 77 — OFX cortado é recusado inteiro, e OFX sem saldo não vira saldo zero', async () => {
    const c = await conta(), inteiro = ofx([['F1', '2026-08-03', '50.00', 'PIX A'], ['F2', '2026-08-04', '-80.00', 'ALUGUEL']])
    for (const corte of [inteiro.indexOf('ALUGUEL'), inteiro.indexOf('<MEMO>ALUGUEL') - 12, inteiro.indexOf('</BANKTRANLIST>'), inteiro.indexOf('</OFX>')]) recusa(await importar(c, inteiro.slice(0, corte)), /incompleto/)
    assert.equal((await extrato(c)).length, 0)
    const conferencia = async () => ok(await call(`/api/erp/conciliacao/lancamentos?saldo_conta=${c}`)).saldo_extrato
    ok(await importar(c, inteiro.replace('</BANKTRANLIST>', '</BANKTRANLIST><LEDGERBAL><BALAMT><DTASOF>20260804</LEDGERBAL>')))
    assert.equal((await extrato(c)).length, 2); assert.equal(await conferencia(), null)
    ok(await importar(c, ofx([['F3', '2026-08-05', '30.00', 'PIX B']], ['0.00', '2026-08-05']))); assert.equal(await conferencia(), 0, 'o zero do banco vale')
    const cartao = ok(await post('/api/erp/cartoes-corporativos', { nome: 'Cartão Cortado', emissor_id: 101, dia_fechamento: 10, dia_vencimento: 20, categoria_padrao_id: 101 }))
    recusa(await post('/api/erp/cartoes-corporativos/importar', { cartao_id: Number(cartao.id ?? cartao.record?.id), competencia: '2026-08', formato: 'ofx', conteudo: inteiro.slice(0, -20), simular: true }), /incompleto/, 400)
  })

  await check('Cenário 78 — regra automática não lança a despesa que já está em contas a pagar; depois da baixa, a linha concilia', async () => {
    const c = await conta(5000), outro = await pessoa('Fornecedor Cenário 78')
    const doMesmo = await titulo('pagar', 781.13, '2026-07-20', c)
    await titulo('pagar', 782.17, '2026-08-07', c, { fornecedor_id: outro })
    await titulo('pagar', 783.19, '2026-07-10', c, { fornecedor_id: outro })
    await titulo('pagar', 784.23, '2026-08-05', c, { tipo_lancamento: 'previsao' })
    await regra('DEB C78', c)
    const r = ok(await importar(c, ofx([['F1', '2026-08-05', '-781.13', 'DEB C78 A'], ['F2', '2026-08-05', '-782.17', 'DEB C78 B'], ['F3', '2026-08-05', '-783.19', 'DEB C78 C'], ['F4', '2026-08-05', '-784.23', 'DEB C78 D'], ['F5', '2026-08-05', '-781.13', 'DEB C78 E']]), { applyRules: true })).regras
    assert.deepEqual([r.lancadas, r.falhas.length, r.para_conciliar.length], [3, 0, 2], JSON.stringify(r))
    assert.match(r.para_conciliar[0].motivo, /conta a pagar em aberto .* vencimento em 20\/07\/2026/); assert.match(r.para_conciliar[1].motivo, /Fornecedor Cenário 78/)
    assert.deepEqual((await extrato(c)).map(x => x.status), ['pendente', 'pendente', 'conciliada', 'conciliada', 'conciliada'], 'uma conta em aberto segura uma linha só')
    const pagamento = await baixar('pagar', doMesmo.parcela, c, '2026-08-05', 781.13), [linha] = await extrato(c)
    ok(await conciliar(linha, { pagamento_id: pagamento })); assert.equal((await extrato(c))[0].status, 'conciliada')
  })
}
