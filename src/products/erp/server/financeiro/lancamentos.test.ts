import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validarDataExtrato, validarRepasse } from '../../regras/contas-bancarias'
import { validarDataBaixa } from '../../regras/contas-receber'
import { validarParcelas } from '../../regras/geral'
import { requireCents } from '../../shared/erpMoney'
import { csvNumber, parseCsvTransactions } from './bankImportRepository'
import { cardInstallments } from './cardReceipts'
import { assertSettlementReplay, settlementIdentity } from './settlementIdentity'
import { assertKnownFields } from '../cadastros/knownFields'

test('CB-33: repasse do cartão aceita até 5% de diferença', () => {
  const repasse = (creditado: number) => validarRepasse({ creditado, previsto: 196, tolerancia: 0.05 })
  for (const valor of [196, 205.8, 186.2]) assert.equal(repasse(valor).ok, true, String(valor))
  for (const valor of [1, 186.19, 205.81, 900]) assert.equal(repasse(valor).ok, false, String(valor))
})

test('CB-38: extrato aceita até 5 dias à frente e recusa ano absurdo', () => {
  const extrato = (data: string) => validarDataExtrato({ data, hoje: '2027-01-01' }).ok
  assert.deepEqual(['2027-01-06', '2027-01-07', '2000-01-01', '0001-01-01'].map(extrato), [true, false, true, false])
})

test('CR-19, GE-12: data antiga demais na baixa e ano absurdo no vencimento são recusados', () => {
  assert.equal(validarDataBaixa({ data: '0026-01-01', hoje: '2027-01-01' }).ok, false)
  assert.equal(validarDataBaixa({ data: '2026-12-31', hoje: '2027-01-01' }).ok, true)
  const parcela = (vencimento: string) => validarParcelas({ valores: [10], vencimentos: [vencimento], total: 10, documento: 'do título' }).ok
  assert.deepEqual(['1999-12-31', '2027-02-01', '2999-01-01'].map(parcela), [false, true, false])
})

test('GE-10: três casas decimais são recusadas; sobra de ponto flutuante não conta', () => {
  for (const valor of [10, '10,25', 0.1 + 0.2, '', null, undefined]) assert.doesNotThrow(() => requireCents(valor))
  for (const valor of [1.005, '10,255']) assert.throws(() => requireCents(valor), /2 casas decimais/)
})

test('CB-39: número do CSV entende sinal, D/C, parênteses e devolve NaN quando não lê', () => {
  assert.deepEqual(['1.234,56', '-10,00', '10,00-', '(10,00)', '10,00 D', '10,00 C', 'R$ 5,00'].map(v => csvNumber(v, ',')), [1234.56, -10, -10, -10, -10, 10, 5])
  for (const ruim of ['abc', '1,2,3', '10,255']) assert.ok(Number.isNaN(csvNumber(ruim, ',')), ruim)
})

test('CB-39: linha ilegível recusa o arquivo inteiro e diz qual é', () => {
  const mapa = { formato_data: 'dd/mm/aaaa', coluna_data: 'Data', coluna_descricao: 'Historico', coluna_valor: 'Valor' } as unknown as Parameters<typeof parseCsvTransactions>[1]
  assert.throws(() => parseCsvTransactions('Data;Historico;Valor\n02/12/2026;ok;10,00\n31/02/2026;data ruim;5,00\n', mapa), /3/)
})

test('CB-06: cartão aceita de 1 a 24 parcelas inteiras', () => {
  assert.deepEqual([undefined, 1, '3', 24].map(cardInstallments), [1, 1, 3, 24])
  for (const ruim of [0, -1, 2.7, 25, 'abc']) assert.throws(() => cardInstallments(ruim), /parcelas/, String(ruim))
})

test('CD-33: campo desconhecido de produto é recusado e sugere o certo', () => {
  assert.doesNotThrow(() => assertKnownFields('produtos', { nome: 'A', preco: 10 }))
  assert.throws(() => assertKnownFields('produtos', { nome: 'A', preco_venda: 10 }), /use preco/)
})

test('CR-72: parcelas do cartão entram na conferência da repetição; baixa antiga, sem esse dado, ainda se repete', () => {
  const baixa = (parcelas?: number) => settlementIdentity('receber', 1, { valor: 300, parcelas_cartao: parcelas })
  const repetir = (salva: object, parcelas?: number) => () => assertSettlementReplay({ settlementRequest: salva }, baixa(parcelas))
  assert.doesNotThrow(repetir(baixa(3), 3))
  assert.doesNotThrow(repetir(baixa(), 1), 'sem informar é 1 parcela')
  assert.throws(repetir(baixa(3), 6), { code: 'IDEMPOTENCY_CONFLICT' })
  const { cardInstallments: _novo, ...antiga } = baixa(3)
  void _novo
  assert.doesNotThrow(repetir(antiga, 3))
  assert.throws(repetir({ ...antiga, amount: '299.00' }, 3), { code: 'IDEMPOTENCY_CONFLICT' })
})
