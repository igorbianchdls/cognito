import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hojeDaEmpresa } from './geral'
import { exigenciaIbsCbs, validarCompetencia } from './notas-servico'
import { formatarDocumento, limparDocumento, validCnpj, validCpf } from '../shared/cpfCnpj'

test('NS-15: competência de hoje ou do passado é aceita', () => {
  assert.equal(validarCompetencia({ competencia: '2026-11-24', hoje: '2026-11-24' }).ok, true)
  assert.equal(validarCompetencia({ competencia: '2026-10-31', hoje: '2026-11-24' }).ok, true)
})

test('NS-15: competência futura é recusada com a mensagem da regra', () => {
  const resultado = validarCompetencia({ competencia: '2026-11-25', hoje: '2026-11-24' })
  assert.equal(resultado.ok, false)
  if (!resultado.ok) {
    assert.equal(resultado.regra, 'NS-15')
    assert.equal(resultado.mensagem, 'A competência não pode ser futura.')
    assert.equal(resultado.codigo, 'VALIDATION_ERROR')
  }
})

test('NS-15 + GE-01: às 22h em São Paulo, competência "de amanhã" pelo UTC é recusada', () => {
  const agora = new Date('2026-11-25T01:05:00Z')
  const hoje = hojeDaEmpresa('America/Sao_Paulo', agora)
  assert.equal(validarCompetencia({ competencia: '2026-11-25', hoje }).ok, false)
  assert.equal(validarCompetencia({ competencia: '2026-11-24', hoje }).ok, true)
})

test('NS-35: IBS/CBS obrigatório pela competência e pelo subitem da LC 116', () => {
  const de = (regime: string, codigoTributacao: string, competencia: string) => exigenciaIbsCbs({ regime, codigoTributacao, competencia }).exigencia
  assert.equal(de('simples_nacional', '140101', '2026-12-31'), 'avisar')
  // Simples: março de 2027 em qualquer serviço; quem optou pelo regime regular segue a data de todos.
  assert.equal(de('simples_nacional', '140101', '2027-02-28'), 'avisar')
  assert.equal(de('simples_nacional_excesso', '140101', '2027-03-01'), 'obrigatorio')
  assert.equal(exigenciaIbsCbs({ regime: 'simples_nacional', codigoTributacao: '140101', competencia: '2027-01-01', regimeRegular: true }).exigencia, 'obrigatorio')
  assert.equal(de('lucro_presumido', '140101', '2027-01-01'), 'obrigatorio')
  for (const codigo of ['010301', '010501', '010901', '160101']) {
    assert.equal(de('lucro_presumido', codigo, '2027-02-28'), 'avisar')
    assert.equal(de('lucro_presumido', codigo, '2027-03-01'), 'obrigatorio')
  }
  assert.equal(de('mei', '140101', '2027-06-01'), 'avisar')
})

test('NS-36: CNPJ com letras, CNPJ só com números e CPF', () => {
  assert.equal(validCnpj('12.ABC.345/01DE-35'), true)
  assert.equal(validCnpj('12.abc.345/01de-35'), true)
  assert.equal(validCnpj('12.ABC.345/01DE-36'), false)
  assert.equal(validCnpj('12.ABD.345/01DE-35'), false)
  assert.equal(validCnpj('11.222.333/0001-81'), true)
  assert.equal(validCnpj('11.222.333/0001-82'), false)
  assert.equal(validCnpj('00000000000000'), false)
  assert.equal(limparDocumento('12.abc.345/01de-35'), '12ABC34501DE35')
  assert.equal(limparDocumento('CNPJ 11.222.333/0001-81'), '11222333000181')
  assert.equal(limparDocumento('CPF 529.982.247-25'), '52998224725')
  assert.equal(validCpf('CPF 529.982.247-25'), true)
  assert.equal(limparDocumento(null), '')
  assert.equal(formatarDocumento('12ABC34501DE35'), '12.ABC.345/01DE-35')
  assert.equal(formatarDocumento('52998224725'), '529.982.247-25')
  assert.equal(formatarDocumento('Não informado'), 'Não informado')
})
