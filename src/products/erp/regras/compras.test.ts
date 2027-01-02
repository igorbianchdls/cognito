import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fatorCustoCompra, validarContaPagarDaCompra, validarDataRecebimento, validarEdicaoCompra, validarRastreioRecebimento } from './compras'
import { lineAmount, newItem, splitInstallments } from '../frontend/modules/compras/purchaseWorkspaceModel'

const regra = (r: object) => (r as { ok: boolean }).ok
test('CP-07: edita cotação e pedido sem recebimento', () => {
  const pode = (situacao: string, tipoMovimento: string, temRecebimento = false) => regra(validarEdicaoCompra({ situacao, tipoMovimento, temRecebimento }))
  assert.deepEqual([pode('rascunho', 'cotacao'), pode('confirmada', 'pedido_compra'), pode('confirmada', 'pedido_recorrente')], [true, true, true])
  assert.deepEqual([pode('confirmada', 'pedido_compra', true), pode('confirmada', 'compra'), pode('cancelada', 'cancelada')], [false, false, false])
})
test('CP-14: pedido gera previsão, não conta a pagar; cotação não gera nada', () => {
  assert.equal(regra(validarContaPagarDaCompra({ tipoMovimento: 'pedido_compra', previsao: true })), true)
  assert.equal(regra(validarContaPagarDaCompra({ tipoMovimento: 'cotacao', previsao: true })), false)
})
test('CP-22: desconto reduz o custo, despesas aumentam e imposto retido não mexe', () => {
  assert.equal(fatorCustoCompra({ subtotal: 100, desconto: 10, frete: 5, impostos_adicionais: 5, impostos_retidos: 20, total: 80 }), 1)
  assert.equal(fatorCustoCompra({ subtotal: 100, desconto: 10, desconto_calculado: '20' }), 0.8)
  assert.equal(fatorCustoCompra({ subtotal: 0 }), 1)
})
test('CP-23: lote obrigatório e um número de série por unidade', () => {
  const base = { produto: 'X', quantidade: 2, controlaLote: false, controlaSerie: false }
  assert.equal(regra(validarRastreioRecebimento(base)), true)
  assert.equal(regra(validarRastreioRecebimento({ ...base, controlaLote: true, lote: ' ' })), false)
  assert.equal(regra(validarRastreioRecebimento({ ...base, controlaSerie: true, series: ['A', 'B'] })), true)
  for (const series of [[], ['A'], ['A', 'A'], ['A', 'B', 'C']]) assert.equal(regra(validarRastreioRecebimento({ ...base, controlaSerie: true, series })), false)
  assert.equal(regra(validarRastreioRecebimento({ ...base, quantidade: 1.5, controlaSerie: true, series: ['A'] })), false)
})
test('CP-24: data do recebimento', () => {
  const data = (d: string, compra = '2027-01-05') => regra(validarDataRecebimento({ data: d, dataCompra: compra, hoje: '2027-01-10' }))
  assert.deepEqual([data('2027-01-11'), data('2027-01-04'), data('2027-01-05'), data('2027-01-10', '2027-02-01')], [false, false, true, true])
})
test('a tela soma a linha em centavos exatos, como o servidor', () => {
  const linha = (quantidade: string, valorUnitario: string, percentualDesconto = '0') => lineAmount({ ...newItem(), quantidade, valorUnitario, percentualDesconto })
  assert.equal(linha('21.625', '34.12'), 737.85)
  assert.equal(linha('1,5', '0,33', '10'), 0.45)
  assert.deepEqual([linha('', '10'), linha('1', '')], [0, 0])
  assert.deepEqual(splitInstallments(1.15, 1), ['1.15'])
})
