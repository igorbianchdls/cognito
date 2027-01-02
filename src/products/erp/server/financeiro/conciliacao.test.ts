import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeBankText } from '../../frontend/services/readTextFile'
import { finalBalance, parseCsvTransactions, parseOfxBalance, parseOfxTransactions, sameBankAccount } from './bankImportRepository'
import { partyMatch } from './partyMatch'

test('CB-31: o nome do extrato reconhece a pessoa certa', () => {
  const nome = (texto: string, pessoa?: string) => partyMatch(texto, pessoa)
  assert.ok(nome('PIX RECEBIDO ANA BEATRIZ MOREIRA', 'Ana Beatriz Moreira') > 10)
  assert.ok(nome('PIX ANA MOREIRA', 'Ana Beatriz Moreira') > 10, 'sem o nome do meio')
  assert.ok(nome('TED PADARIA SAO JORG', 'Padaria São Jorge Ltda') > 10, 'descrição cortada e sem acento')
  assert.equal(nome('PIX RECEBIDO BRUNO LIMA', 'Ana Beatriz Moreira'), 0)
  assert.equal(nome('PAGAMENTO COMERCIO', 'Comércio de Serviços Ltda') > 9, false, 'só palavras comuns não identificam ninguém')
  assert.equal(nome('QUALQUER', undefined), 0)
})

test('CB-43: linhas iguais sem identificação, ou com a identificação repetida, são transações diferentes', () => {
  const linha = (id: string, valor: string, memo: string) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>20260803<TRNAMT>${valor}${id ? `<FITID>${id}` : ''}<MEMO>${memo}</STMTTRN>`
  const ids = (...linhas: string[]) => parseOfxTransactions(`<OFX>${linhas.join('')}</OFX>`).map(item => item.externalId)
  const iguais = [linha('', '-12.50', 'TARIFA'), linha('', '-12.50', 'TARIFA'), linha('X', '5.00', 'A'), linha('X', '7.00', 'B')]
  assert.equal(new Set(ids(...iguais)).size, 4)
  assert.deepEqual(ids(...iguais), ids(...iguais), 'a identificação é a mesma ao importar de novo')
  assert.equal(ids(linha('X', '5.00', 'A'))[0], 'X', 'a do banco continua valendo')
})

test('Saldo final do CSV: crescente, decrescente e zerado', () => {
  const csv = (...linhas: string[]) => parseCsvTransactions(['Data;Hist;Valor;Saldo', ...linhas].join('\n'), { coluna_data: 'Data', coluna_descricao: 'Hist', coluna_valor: 'Valor', coluna_saldo: 'Saldo', separador: ';', formato_data: 'dd/mm/aaaa' })
  const final = (...linhas: string[]) => { const resultado = csv(...linhas); return finalBalance(Array.isArray(resultado) ? resultado : (resultado as { transactions: Parameters<typeof finalBalance>[0] }).transactions) }
  const crescente = ['03/08/2026;A;100,00;100,00', '05/08/2026;B;50,00;150,00', '05/08/2026;C;10,00;160,00']
  assert.deepEqual(final(...crescente), final(...[...crescente].reverse()))
  assert.match(JSON.stringify(final(...crescente)), /160/)
  assert.match(JSON.stringify(final('03/08/2026;A;100,00;100,00', '05/08/2026;S;-100,00;0,00')), /:0\b/)
})

test('CB-44: conta do arquivo é comparada sem pontuação nem zeros à esquerda', () => {
  assert.equal(sameBankAccount(['12345-6'], '000123456'), true)
  assert.equal(sameBankAccount(['12345-6'], '99999'), false)
})

test('Extrato em Windows-1252 é lido com acento', () => {
  const texto = 'Data;Histórico;Valor'
  assert.equal(decodeBankText(Buffer.from(texto, 'latin1')), texto)
  assert.equal(decodeBankText(Buffer.from(texto, 'utf8')), texto)
})

test('CB-52: OFX cortado é recusado; banco que não fecha as transações continua valendo', () => {
  const linha = (valor: string, fim = '</STMTTRN>') => `<STMTTRN><DTPOSTED>20260803<TRNAMT>${valor}<FITID>${valor}<MEMO>M${fim}`
  const valores = (texto: string) => parseOfxTransactions(texto).map(item => item.amount)
  assert.deepEqual(valores(`<OFX><BANKTRANLIST>${linha('1.00', '')}${linha('2.00', '')}</BANKTRANLIST></OFX>`), [1, 2])
  assert.deepEqual(valores(`<OFX><BANKTRANLIST>${linha('1.00')}${linha('2.00', '')}${linha('3.00')}</BANKTRANLIST></OFX>`), [1, 2, 3], 'uma no meio sem fechar não some')
  for (const cortado of [`<OFX><BANKTRANLIST>${linha('1.00')}${linha('2.00', '')}`, `<OFX><BANKTRANLIST>${linha('1.00')}`, `<OFX><BANKTRANLIST>${linha('1.00')}</BANKTRANLIST>`, `${linha('1.00')}${linha('2.00', '')}`]) assert.throws(() => valores(cortado), /incompleto/)
})

test('CB-53: OFX sem valor de saldo fica sem saldo; zero informado vale', () => {
  const saldo = (campo: string) => parseOfxBalance(`<LEDGERBAL>${campo}<DTASOF>20260803</LEDGERBAL>`)
  assert.equal(saldo(''), null); assert.equal(saldo('<BALAMT>'), null); assert.equal(saldo('<BALAMT></BALAMT>'), null)
  assert.deepEqual(saldo('<BALAMT>0.00'), { amount: 0, date: '2026-08-03' })
})
