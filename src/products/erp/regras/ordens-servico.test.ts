import assert from 'node:assert/strict'
import test from 'node:test'
import { estoqueEsperadoDaOS, recusaPecasDaConclusao, validarEntregaDaVendaDeOS } from './ordens-servico'
import { validarCategoriaDeReceita } from './vendas'

test('OS-05: reserva ao aprovar, baixa ao concluir, nada quando a venda assume', () => {
  const espera = (situacao: string, vendaConfirmada = false) => estoqueEsperadoDaOS({ situacao, vendaConfirmada })
  assert.deepEqual(['rascunho', 'orcamento_pendente', 'aprovada', 'em_execucao', 'concluida', 'cancelada'].map(s => espera(s)),
    ['nada', 'nada', 'reservado', 'reservado', 'baixado', 'nada'])
  assert.equal(espera('concluida', true), 'nada')
})

test('OS-11 e OS-12: a recusa diz o que fazer', () => {
  const falta = recusaPecasDaConclusao('Falta 1 de Tela.')
  assert.equal(falta.regra, 'OS-11')
  assert.match(falta.mensagem, /Falta 1 de Tela\./)
  assert.equal(validarEntregaDaVendaDeOS({ entregarDepois: true, pecasJaUsadas: true }).ok, false)
  assert.equal(validarEntregaDaVendaDeOS({ entregarDepois: true, pecasJaUsadas: false }).ok, true)
  assert.equal(validarEntregaDaVendaDeOS({ entregarDepois: false, pecasJaUsadas: true }).ok, true)
})

test('VD-66: só categoria de receita que sirva', () => {
  assert.equal(validarCategoriaDeReceita({ encontrada: true, tipo: 'receita', serve: true }).ok, true)
  const despesa = validarCategoriaDeReceita({ encontrada: true, tipo: 'despesa', serve: false })
  assert.equal(despesa.ok, false)
  if (!despesa.ok) assert.match(despesa.mensagem, /categoria de receita/)
})
