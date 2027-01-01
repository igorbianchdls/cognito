import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoTituloParecidoComVenda } from './contas-receber'
import { avisoSaldoNegativo, validarFechamentoFatura, validarTransferencia } from './contas-bancarias'

test('CR-03: aviso de título parecido com venda', () => {
  assert.equal(avisoTituloParecidoComVenda({ vendas: [] }), null)
  assert.match(avisoTituloParecidoComVenda({ vendas: [{ numero: 'VEN-2026-0160', total: 180 }] })!, /VEN-2026-0160/)
})

test('CB-10: aviso de saldo negativo', () => {
  assert.equal(avisoSaldoNegativo({ conta: 'Caixa', saldo: 100, valor: 100 }), null)
  const aviso = avisoSaldoNegativo({ conta: 'Caixa', saldo: 100, valor: 150.5 })!
  assert.match(aviso, /Caixa ficará com saldo negativo/)
  assert.match(aviso, /50,50/)
})

test('CB-10, CB-13: transferência em centavos inteiros, até o limite e sem data futura', () => {
  const base = { valor: 10, data: '2027-01-01', hoje: '2027-01-01' }
  for (const valor of [0.01, 0.07, 0.29, 1.1, 4.35, 1234567.89, 99999999.99, 100_000_000]) assert.equal(validarTransferencia({ ...base, valor }).ok, true, String(valor))
  for (const [valor, texto] of [[0, /maior que zero/], [-1, /maior que zero/], [1.005, /2 casas/], [10.001, /2 casas/], [100_000_000.01, /100\.000\.000,00/], [1e13, /100\.000\.000,00/]] as const) {
    const r = validarTransferencia({ ...base, valor })
    assert.match(r.ok ? '' : r.mensagem, texto, String(valor))
  }
  const futura = validarTransferencia({ ...base, data: '2027-01-02' })
  assert.equal(!futura.ok && futura.regra, 'CB-13')
  assert.match(futura.ok ? '' : futura.mensagem, /02\/01\/2027/)
})

test('CB-24: fatura fecha a partir do mês dela', () => {
  assert.equal(validarFechamentoFatura({ competencia: '2027-01', hoje: '2027-01-01' }).ok, true)
  assert.equal(validarFechamentoFatura({ competencia: '2026-12', hoje: '2027-01-01' }).ok, true)
  const futura = validarFechamentoFatura({ competencia: '2027-02', hoje: '2027-01-31' })
  assert.match(futura.ok ? '' : futura.mensagem, /02\/2027.*01\/02\/2027/)
})
