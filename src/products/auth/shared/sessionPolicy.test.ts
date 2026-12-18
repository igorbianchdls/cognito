import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loginAfterExit, sessionState, SESSION_IDLE_MS, SESSION_MAX_MS } from './sessionPolicy'

const hora = 60 * 60 * 1000
test('sessão: 2 horas sem uso encerram, com aviso no último minuto', () => {
  const agora = 10 * 24 * hora, criadaEm = agora - hora
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora - hora, criadaEm }), { estado: 'ok' })
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora - SESSION_IDLE_MS + 30000, criadaEm }), { estado: 'aviso', restanteMs: 30000 })
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora - SESSION_IDLE_MS, criadaEm }), { estado: 'inatividade' })
})

test('sessão: 7 dias depois da entrada pede o login de novo, mesmo com uso', () => {
  const agora = 30 * 24 * hora
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora, criadaEm: agora - SESSION_MAX_MS }), { estado: 'expirada' })
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora, criadaEm: agora - SESSION_MAX_MS + hora }), { estado: 'ok' })
  assert.deepEqual(sessionState({ agora, ultimaAtividade: agora, criadaEm: null }), { estado: 'ok' })
})

test('sessão: o login diz o motivo e volta para a página, só do próprio site', () => {
  assert.equal(loginAfterExit('inatividade', '/erp/vendas/pedidos?x=1'), '/login?motivo=inatividade&redirect_url=%2Ferp%2Fvendas%2Fpedidos%3Fx%3D1')
  assert.equal(loginAfterExit('expirada', '/'), '/login?motivo=expirada')
  assert.equal(loginAfterExit('expirada', '//outro.site'), '/login?motivo=expirada')
})
