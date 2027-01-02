import { test } from 'node:test'
import assert from 'node:assert/strict'
import { custoDoEstorno, custoMedioApos, diferencaDaContagem, escolherKitsProntos, escolherLocaisDaVenda, validarRastreio, validarQuantidadeSerie, validarSaidaEstoque } from './estoque'

const media = (quantidadeAtual: number, custoMedioAtual: number, quantidadeMovimento: number, custoEntrada: number, estornoEntrada = false) =>
  custoMedioApos({ quantidadeAtual, custoMedioAtual, quantidadeMovimento, custoEntrada, estornoEntrada })

test('ES-06: entrada sobre saldo positivo faz a média ponderada', () => {
  assert.equal(media(10, 5, 10, 7), 6)
  assert.equal(media(0, 0, 4, 2.5), 2.5)
  assert.equal(media(3, 10, 1, 14), 11)
})

test('ES-06: entrada sobre saldo negativo usa o custo da entrada, não a média sobre quantidade negativa', () => {
  assert.equal(media(-10, 5, 15, 8), 8)
  // Antes dava (−10×5 + 15×8) ÷ 5 = 14.
  assert.equal(media(-10, 20, 11, 1), 1)
  // Antes dava (−10×20 + 11×1) ÷ 1 = −189, que o banco recusava (custo_medio >= 0).
  assert.ok(media(-10, 20, 11, 1) >= 0)
  assert.equal(media(0, 9, 5, 4), 4)
})

test('ES-06: entrada que zera o saldo zera o custo; que deixa o saldo ainda negativo mantém o custo', () => {
  assert.equal(media(-5, 5, 5, 8), 0)
  assert.equal(media(-10, 5, 3, 8), 5)
})

test('ES-06: saída não muda o custo médio; estorno de entrada recompõe a média', () => {
  assert.equal(media(10, 6, -4, 6), 6)
  assert.equal(media(-2, 6, -4, 6), 6)
  assert.equal(media(20, 6, -10, 7, true), 5)
})

const linha = (id: string, quantidade: number, produtoId = 1, permiteNegativo = false) => ({ id, produtoId, produto: `P${produtoId}`, quantidade, permiteNegativo })
const local = (id: number, disponivel: Record<number, number>, vencido?: Record<number, number>) => ({ id, nome: `Local ${id}`, disponivel, vencido })
const escolhidos = (linhas: ReturnType<typeof linha>[], locais: ReturnType<typeof local>[]) => {
  const { resultado, locais: mapa } = escolherLocaisDaVenda({ linhas, locais })
  return resultado.ok ? Object.fromEntries(mapa) : resultado.mensagem
}

test('ES-13: o padrão vem primeiro; sem saldo nele, a venda sai do local que atende tudo', () => {
  assert.deepEqual(escolhidos([linha('a', 2)], [local(1, { 1: 5 }), local(2, { 1: 9 })]), { a: 1 })
  assert.deepEqual(escolhidos([linha('a', 8)], [local(1, { 1: 0 }), local(2, { 1: 10 })]), { a: 2 })
  assert.deepEqual(escolhidos([linha('a', 1), linha('b', 1, 2)], [local(1, { 1: 5 }), local(2, { 1: 1, 2: 1 })]), { a: 2, b: 2 })
})

test('ES-13: sem um local para tudo, cada linha sai inteira de um; a maior escolhe antes', () => {
  assert.deepEqual(escolhidos([linha('a', 1), linha('b', 1, 2)], [local(1, { 1: 5 }), local(2, { 2: 1 })]), { a: 1, b: 2 })
  assert.deepEqual(escolhidos([linha('a', 4), linha('b', 6)], [local(1, { 1: 6 }), local(2, { 1: 4 })]), { a: 2, b: 1 })
})

test('ES-13: linhas repetidas do mesmo produto acham a combinação que cabe nos locais', () => {
  assert.deepEqual(escolhidos([linha('a', 3), linha('b', 2), linha('c', 2)], [local(1, { 1: 4 }), local(2, { 1: 3 })]), { a: 2, b: 1, c: 1 })
  assert.deepEqual(escolhidos([linha('a', 0.3), linha('b', 0.2), linha('c', 0.2), linha('d', 1, 2)], [local(1, { 1: 0.4, 2: 1 }), local(2, { 1: 0.3 })]), { a: 2, b: 1, c: 1, d: 1 })
  assert.match(String(escolhidos([linha('a', 3), linha('b', 3), linha('c', 1)], [local(1, { 1: 5 }), local(2, { 1: 2 })])), /em um único local/)
  // Muitas linhas sem solução: responde logo, com a recusa.
  const inicio = Date.now()
  assert.match(String(escolhidos(Array.from({ length: 50 }, (_, i) => linha(`l${i}`, 3)), Array.from({ length: 12 }, (_, i) => local(i + 1, { 1: 12.5 + i / 100 })))), /insuficiente/)
  assert.ok(Date.now() - inicio < 2000)
})

test('ES-13: a recusa mostra o saldo real de cada local', () => {
  assert.equal(escolhidos([linha('a', 8)], [local(1, { 1: 6 }), local(2, { 1: 4 })]),
    'Estoque disponível insuficiente para P1 em um único local. Disponível: 10 (Local 1: 6; Local 2: 4). Transfira entre os locais ou separe o item em linhas que caibam em cada local.')
  assert.equal(escolhidos([linha('a', 11)], [local(1, { 1: 6 }), local(2, { 1: 4 })]), 'Estoque disponível insuficiente para P1. Disponível: 10 (Local 1: 6; Local 2: 4).')
  assert.equal(escolhidos([linha('a', 30), linha('b', 30)], [local(1, { 1: 50 })]), 'Estoque disponível insuficiente para P1. Disponível: 50.')
  assert.equal(escolhidos([linha('a', 1)], [local(1, {})]), 'Estoque disponível insuficiente para P1. Disponível: 0.')
})

test('ES-13: produto que aceita negativo fica no padrão quando nenhum local tem saldo', () => {
  assert.deepEqual(escolhidos([linha('a', 3, 1, true)], [local(1, {}), local(2, { 1: 1 })]), { a: 1 })
  assert.deepEqual(escolhidos([linha('a', 3, 1, true)], [local(1, {}), local(2, { 1: 3 })]), { a: 2 })
  // Com uma divisão que cabe, nenhum local fica negativo; sem ela, fica devendo no padrão.
  assert.deepEqual(escolhidos([linha('a', 3, 1, true), linha('b', 2, 1, true), linha('c', 2, 1, true)], [local(1, { 1: 4 }), local(2, { 1: 3 })]), { a: 2, b: 1, c: 1 })
  assert.deepEqual(escolhidos([linha('a', 9, 1, true), linha('b', 2, 1, true)], [local(1, { 1: 4 }), local(2, { 1: 3 })]), { a: 1, b: 2 })
})

test('ES-25: lote, validade e série exigem o controle ligado no produto', () => {
  const produto = { produto: 'P', controlaLote: false, controlaSerie: false }
  assert.ok(validarRastreio(produto).ok)
  assert.ok(!validarRastreio({ ...produto, lote: 'L1' }).ok)
  assert.ok(!validarRastreio({ ...produto, validade: '2027-06-30' }).ok)
  assert.ok(!validarRastreio({ ...produto, controlaLote: true, series: ['S1'] }).ok)
  assert.ok(validarRastreio({ ...produto, controlaLote: true, controlaSerie: true, lote: 'L1', series: ['S1'] }).ok)
  assert.ok(!validarRastreio({ ...produto, controlaLote: true, validade: '2027-06-30' }).ok, 'validade sem lote')
})

test('ES-28: número de série pede quantidade inteira e números sem repetição', () => {
  assert.ok(validarQuantidadeSerie({ produto: 'P', quantidade: 2, series: ['A', 'B'] }).ok)
  assert.ok(validarQuantidadeSerie({ produto: 'P', quantidade: 0 }).ok)
  assert.ok(!validarQuantidadeSerie({ produto: 'P', quantidade: 1.5 }).ok)
  assert.ok(!validarQuantidadeSerie({ produto: 'P', quantidade: 2, series: ['A', ' A '] }).ok)
})

test('ES-31: a recusa avisa das unidades vencidas', () => {
  assert.equal(escolhidos([linha('a', 6)], [local(1, { 1: 5 }, { 1: 4 })]),
    'Estoque disponível insuficiente para P1. Disponível: 5. Há 4 unidade(s) vencida(s), que não podem ser vendidas.')
})

test('ES-06: devolução de compra sai pelo custo do recebimento, ou pelo médio quando o resto ficaria com valor negativo', () => {
  assert.equal(custoDoEstorno({ quantidadeAtual: 10, custoMedioAtual: 8, quantidade: 4, custoRecebido: 10 }), 10)
  assert.equal(custoDoEstorno({ quantidadeAtual: 21, custoMedioAtual: 4, quantidade: 8, custoRecebido: 50 }), 4)
  assert.equal(custoDoEstorno({ quantidadeAtual: 10, custoMedioAtual: 4, quantidade: 10, custoRecebido: 50 }), 50)
})

test('ES-03: entrada sobre saldo negativo é aceita mesmo com a permissão desligada; saída não', () => {
  const valida = (fisicoAtual: number, fisicoDepois: number) => validarSaidaEstoque({ produto: 'X', fisicoAtual, fisicoDepois, reservado: 0 }).ok
  assert.equal(valida(-4, -2), true); assert.equal(valida(-4, -5), false); assert.equal(valida(4, -1), false); assert.equal(valida(4, 0), true)
})

test('ES-21: a diferença da contagem é contra o saldo da hora em que se contou', () => {
  const conta = (contado: number, sistemaNaContagem: number, sistemaAgora: number) => diferencaDaContagem({ produto: 'X', contado, sistemaNaContagem, sistemaAgora })
  assert.equal(conta(10, 10, 7).diferenca, 0); assert.equal(conta(11, 10, 7).diferenca, 1); assert.equal(conta(7, 10, 10).diferenca, -3)
  assert.equal(conta(2, 10, 1).resultado.ok, false); assert.equal(conta(0, 10, 10).resultado.ok, true)
})

test('ES-32: o kit sai pronto quando um local atende a linha inteira, sem usar o mesmo saldo duas vezes', () => {
  const linhas = [{ id: 1, produtoId: 9, quantidade: 2 }, { id: 2, produtoId: 9, quantidade: 4 }]
  assert.deepEqual(escolherKitsProntos({ linhas, saldos: [{ produtoId: 9, disponivel: 5 }] }), [2])
  assert.deepEqual(escolherKitsProntos({ linhas, saldos: [{ produtoId: 9, disponivel: 3 }, { produtoId: 9, disponivel: 4 }] }), [2, 1])
  assert.deepEqual(escolherKitsProntos({ linhas, saldos: [{ produtoId: 8, disponivel: 50 }] }), [])
})
