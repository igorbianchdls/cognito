import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validarCondicoesCliente, validarDocumentoPessoa } from './cadastros'

test('CD-04: limite vazio ou ≥ 0 é aceito; negativo ou inválido é recusado', () => {
  for (const limiteCredito of [null, undefined, 0, 5000]) assert.equal(validarCondicoesCliente({ limiteCredito }).ok, true)
  for (const limiteCredito of [-1, NaN, Infinity]) {
    const resultado = validarCondicoesCliente({ limiteCredito })
    assert.equal(!resultado.ok && resultado.mensagem, 'Limite de crédito inválido.')
  }
})

test('CD-04: bloqueio comercial exige motivo', () => {
  assert.equal(validarCondicoesCliente({ bloqueado: true, motivoBloqueio: 'Inadimplente' }).ok, true)
  assert.equal(validarCondicoesCliente({ bloqueado: false }).ok, true)
  for (const motivoBloqueio of [undefined, null, '   ']) {
    const resultado = validarCondicoesCliente({ bloqueado: true, motivoBloqueio })
    assert.equal(!resultado.ok && resultado.mensagem, 'Informe o motivo do bloqueio comercial.')
  }
})

test('CD-06: CPF e CNPJ com dígitos certos, vazio ou de estrangeiro são aceitos; errados são recusados', () => {
  for (const documento of ['', null, undefined, '529.982.247-25', '52998224725', '11.222.333/0001-81']) assert.equal(validarDocumentoPessoa({ documento }).ok, true, String(documento))
  for (const documento of ['123.456.789-00', '11111111111', '11222333000180', '123']) assert.equal(validarDocumentoPessoa({ documento }).ok, false, documento)
  assert.equal(validarDocumentoPessoa({ documento: 'AB123456', estrangeira: true }).ok, true)
})
