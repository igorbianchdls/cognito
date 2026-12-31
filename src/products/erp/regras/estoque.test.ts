import { test } from 'node:test'
import assert from 'node:assert/strict'
import { custoMedioApos } from './estoque'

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
