import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as pdv from './pdv'
import * as vendas from './vendas'
import type { Resultado } from './resultado'

const regra = (r: Resultado) => r.ok ? null : r.regra
const agora = new Date('2026-12-29T12:00:00Z')

test('PDV-01: só o dono do turno aberto opera', () => {
  assert.equal(regra(pdv.validarTurnoDoOperador({ situacao: 'aberto', operadorId: 3 }, 3)), null)
  for (const [turno, pessoa] of [[null, 3], [{ situacao: 'fechado', operadorId: 3 }, 3], [{ situacao: 'aberto', operadorId: 3 }, 4]] as const)
    assert.equal(regra(pdv.validarTurnoDoOperador(turno, pessoa)), 'PDV-01')
})
test('PDV-02: um turno por caixa e por operador', () => {
  const base = { caixaAtivo: true, caixaAberto: false, operadorComTurno: false }
  assert.equal(regra(pdv.validarAberturaDeTurno(base)), null)
  for (const muda of [{ caixaAtivo: false }, { caixaAberto: true }, { operadorComTurno: true }]) assert.equal(regra(pdv.validarAberturaDeTurno({ ...base, ...muda })), 'PDV-02')
})
test('PDV-03 e PDV-04: pagamentos somam o total e só o dinheiro tem troco', () => {
  const certo = [{ tipo: 'cartao_credito' as const, valor: 0.1 }, { tipo: 'pix' as const, valor: 0.2 }, { tipo: 'dinheiro' as const, valor: 30, recebido: 50 }]
  assert.equal(regra(pdv.validarPagamentosPdv({ total: 30.3, pagamentos: certo })), null)
  assert.equal(pdv.trocoDaVenda(certo), 20)
  assert.equal(regra(pdv.validarPagamentosPdv({ total: 30.31, pagamentos: certo })), 'PDV-03')
  assert.equal(regra(pdv.validarPagamentosPdv({ total: 30.29, pagamentos: certo })), 'PDV-03')
  assert.equal(regra(pdv.validarPagamentosPdv({ total: 10, pagamentos: [{ tipo: 'pix', valor: 10, recebido: 20 }] })), 'PDV-04')
  assert.equal(regra(pdv.validarPagamentosPdv({ total: 10, pagamentos: [{ tipo: 'dinheiro', valor: 10, recebido: 9 }] })), 'PDV-04')
})
test('PDV-05: crediário exige cliente', () => {
  assert.equal(regra(pdv.validarCrediarioPdv({ temCrediario: true, clienteIdentificado: false })), 'PDV-05')
  assert.equal(regra(pdv.validarCrediarioPdv({ temCrediario: true, clienteIdentificado: true })), null)
})
test('PDV-06: não sai mais dinheiro do que há', () => {
  assert.equal(regra(pdv.validarSaidaDeDinheiro({ valor: 100, esperado: 100 })), null)
  assert.equal(regra(pdv.validarSaidaDeDinheiro({ valor: 100.01, esperado: 100 })), 'PDV-06')
})
test('PDV-07: desconto acima do limite pede autorização', () => {
  assert.equal(regra(pdv.validarDescontoPdv({ percentual: 50, limite: null, autorizado: false })), null)
  assert.equal(regra(pdv.validarDescontoPdv({ percentual: 10, limite: 10, autorizado: false })), null)
  assert.equal(regra(pdv.validarDescontoPdv({ percentual: 11, limite: 10, autorizado: false })), 'PDV-07')
  assert.equal(regra(pdv.validarDescontoPdv({ percentual: 11, limite: 10, autorizado: true })), null)
})
test('PDV-08: vale o preço do servidor', () => {
  const item = { produtoId: 1, nome: 'Café', precoTela: 10, precoAtual: 10 }
  assert.equal(regra(pdv.validarPrecosDaTela([item])), null)
  assert.equal(regra(pdv.validarPrecosDaTela([item, { ...item, precoAtual: 12 }])), 'PDV-08')
})
test('PDV-09: esperado do fechamento e justificativa da diferença', () => {
  const esperado = pdv.esperadoNoFechamento({ abertura: 100, suprimentos: 50, sangrias: 30, transacoes: [
    { sentido: 'entrada', tipo: 'dinheiro', valor: 80 }, { sentido: 'saida', tipo: 'dinheiro', valor: 20 }, { sentido: 'entrada', tipo: 'pix', valor: 15.5 }] })
  assert.deepEqual(esperado, [{ tipo: 'dinheiro', esperado: 180 }, { tipo: 'pix', esperado: 15.5 }])
  assert.equal(regra(pdv.validarConferencia([{ tipo: 'dinheiro', esperado: 180, informado: 180 }])), null)
  assert.equal(regra(pdv.validarConferencia([{ tipo: 'dinheiro', esperado: 180, informado: 179 }])), 'PDV-09')
  assert.equal(regra(pdv.validarConferencia([{ tipo: 'dinheiro', esperado: 180, informado: 179, justificativa: 'moeda' }])), null)
})
test('PDV-10: autorização vale uma vez, para o pedido exato, por 10 minutos', () => {
  const pedido = { situacao: 'autorizado', expiraEm: '2026-12-29T12:05:00Z', assinatura: 'cancelamento:7', pedidoPor: 3 }, uso = { agora, assinatura: 'cancelamento:7', pessoaId: 3 }
  assert.equal(regra(pdv.validarAutorizacao(pedido, uso)), null)
  for (const muda of [{ situacao: 'usado' }, { situacao: 'aguardando' }, { situacao: 'recusado' }, { expiraEm: '2026-12-29T11:59:00Z' }, { assinatura: 'cancelamento:8' }, { pedidoPor: 4 }])
    assert.equal(regra(pdv.validarAutorizacao({ ...pedido, ...muda }, uso)), 'PDV-10')
  assert.equal(regra(pdv.validarDecisao({ ...pedido, situacao: 'aguardando' }, { agora, pessoaId: 1 })), null)
  assert.equal(regra(pdv.validarDecisao({ ...pedido, situacao: 'aguardando' }, { agora, pessoaId: 3 })), 'PDV-10')
  assert.equal(regra(pdv.validarDecisao(pedido, { agora, pessoaId: 1 })), 'PDV-10')
})
test('PDV-11: só funciona liberado e com o estado confirmado', () => {
  assert.equal(regra(pdv.validarPdvAtivo({ liberado: true, ufConfirmada: 'SP', ufAtual: 'SP' })), null)
  assert.equal(regra(pdv.validarPdvAtivo({ liberado: false, ufConfirmada: 'SP', ufAtual: 'SP' })), 'PDV-11')
  assert.equal(regra(pdv.validarPdvAtivo({ liberado: true, ufConfirmada: null, ufAtual: 'SP' })), 'PDV-11')
  assert.equal(regra(pdv.validarPdvAtivo({ liberado: true, ufConfirmada: 'SP', ufAtual: 'RS' })), 'PDV-11')
  assert.equal(pdv.avisoDoEstado('RS').nivel, 'exige')
})
test('VD-58 e VD-59: reembolso na hora até o recebido, se a empresa aceita', () => {
  assert.equal(regra(vendas.validarReembolsoNaHora({ valorCentavos: 500, recebidoCentavos: 1000, reembolsadoCentavos: 500 })), null)
  assert.equal(regra(vendas.validarReembolsoNaHora({ valorCentavos: 501, recebidoCentavos: 1000, reembolsadoCentavos: 500 })), 'VD-58')
  assert.equal(regra(vendas.validarPoliticaDeReembolso({ aceita: false })), 'VD-59')
})
test('VD-60 e VD-61: só desfaz com todas as notas canceláveis, e cancela a venda depois delas', () => {
  const nfce = { tipo: 'nfce', situacao: 'emitida', horas: 0.4 }, nfse = { tipo: 'nfse', situacao: 'emitida', horas: 900 }
  assert.equal(regra(vendas.validarNotasCancelaveis([nfce, nfse, { tipo: 'nfe', situacao: 'emitida', horas: 23 }])), null)
  for (const nota of [{ ...nfce, horas: 0.6 }, { tipo: 'nfe', situacao: 'emitida', horas: 25 }, { ...nfce, situacao: 'aguardando_retorno' }])
    assert.equal(regra(vendas.validarNotasCancelaveis([nfse, nota])), 'VD-60')
  assert.equal(regra(vendas.validarNotasCanceladas({ faltam: 1 })), 'VD-61')
})
test('VD-62: só confirma estorno pendente', () => {
  assert.equal(regra(vendas.validarConfirmacaoDeEstorno({ situacao: 'pendente' })), null)
  assert.equal(regra(vendas.validarConfirmacaoDeEstorno({ situacao: 'confirmado' })), 'VD-62')
})
