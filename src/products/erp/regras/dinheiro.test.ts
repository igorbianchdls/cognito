import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineTotal } from '../shared/erpMoney'

// O preço unitário é gravado com 4 casas (valor_unitario numeric(18,4)); o total do item usa todas elas
// e arredonda só o resultado, para centavos, como a NF-e (quantidade × unitário com 4 casas).
test('total do item usa as 4 casas do preço unitário e arredonda só o total', () => {
  assert.equal(lineTotal(1000, '1.2345'), 1234.5)
  assert.equal(lineTotal(3, '0.335'), 1.01)
  assert.equal(lineTotal('2.5', '10.0001'), 25)
  assert.equal(lineTotal(1, '0.0049'), 0)
  assert.equal(lineTotal(1, '0.005'), 0.01)
})

test('total do item com preço de 2 casas não muda', () => {
  assert.equal(lineTotal(3, '19.90'), 59.7)
  assert.equal(lineTotal('1.5', '33.33'), 50)
  assert.equal(lineTotal(2, '100', '15.5'), 184.5)
})

test('desconto maior que o item e valores negativos continuam barrados', () => {
  assert.throws(() => lineTotal(1, '1.2345', 2), /desconto supera/)
  assert.throws(() => lineTotal(0, 10), /Confira quantidade/)
  assert.throws(() => lineTotal(1, -1), /Confira quantidade/)
})
