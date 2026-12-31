import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dinheiro, ratear } from './impostos'

// Arredondamento para centavos, meio centavo para cima (longe do zero), sem o erro do ponto flutuante:
// 4.015 é guardado como 4.01499999…, e o arredondamento ingênuo dava 4.01.
test('dinheiro(): meio centavo arredonda para cima, inclusive onde o ponto flutuante erra', () => {
  for (const [valor, esperado] of [[4.015, 4.02], [1.005, 1.01], [2.675, 2.68], [10.235, 10.24], [0.125, 0.13], [1234.565, 1234.57], [-4.015, -4.02]] as const)
    assert.equal(dinheiro(valor), esperado, String(valor))
})

test('dinheiro(): valores que não estão no meio do centavo não mudam', () => {
  assert.equal(dinheiro(0.1 + 0.2), 0.3)
  assert.equal(dinheiro(100.004999), 100)
  assert.equal(dinheiro(19.9 * 3), 59.7)
  assert.equal(dinheiro(1000 * 18 / 100), 180)
  assert.equal(dinheiro(0), 0)
})

test('ratear(): a soma das partes é sempre o total', () => {
  const partes = ratear([33.33, 33.33, 33.34], 10)
  assert.equal(dinheiro(partes.reduce((a, b) => a + b, 0)), 10)
})
