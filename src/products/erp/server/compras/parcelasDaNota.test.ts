import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validarNotaDeCompra } from '../../regras/compras'
import { parcelasDaNota } from './parcelasDaNota'

const emissao = '2027-01-02'
const dup = (...valores: number[]) => valores.map((valor, index) => ({ vencimento: `2027-0${index + 2}-10`, valor }))

test('CP-56: uma parcela por duplicata, com a sobra de centavos na última', () => {
  assert.deepEqual(parcelasDaNota({ duplicatas: dup(100, 100, 100), total: 300, emissao }).parcelas.map(p => p.valor), [100, 100, 100])
  const { parcelas, aviso } = parcelasDaNota({ duplicatas: dup(33.33, 33.33, 33.33), total: 100, emissao })
  assert.deepEqual(parcelas, [{ vencimento: '2027-02-10', valor: 33.33 }, { vencimento: '2027-03-10', valor: 33.33 }, { vencimento: '2027-04-10', valor: 33.34 }])
  assert.equal(aviso, null)
})

test('CP-56: sem duplicatas, uma parcela na emissão, sem aviso', () => {
  assert.deepEqual(parcelasDaNota({ duplicatas: [], total: 50, emissao }), { parcelas: [{ vencimento: emissao, valor: 50 }], aviso: null })
})

test('CP-56: soma que não fecha ou duplicata incompleta vira uma parcela só, com aviso', () => {
  const soma = parcelasDaNota({ duplicatas: dup(100, 100), total: 300, emissao })
  assert.deepEqual(soma.parcelas, [{ vencimento: '2027-02-10', valor: 300 }]); assert.match(String(soma.aviso), /somam/)
  assert.match(String(parcelasDaNota({ duplicatas: [...dup(100), { vencimento: '', valor: 200 }], total: 300, emissao }).aviso), /incompletas/)
  assert.equal(parcelasDaNota({ duplicatas: dup(...Array(49).fill(1)), total: 49, emissao }).parcelas.length, 1)
})

test('CP-57: devolução e entrada do emitente não são compra', () => {
  assert.equal(validarNotaDeCompra({ tipo_operacao: 'saida', finalidade: 'normal' }).ok, true)
  assert.equal(validarNotaDeCompra({ tipo_operacao: 'saida', finalidade: 'devolucao' }).ok, false)
  assert.equal(validarNotaDeCompra({ tipo_operacao: 'entrada', finalidade: 'normal' }).ok, false)
})
