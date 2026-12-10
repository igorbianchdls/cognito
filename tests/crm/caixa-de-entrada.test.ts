// Regras da caixa de entrada do CRM: filtros iguais aos da consulta, ordem, conversas que mudam em tempo real e páginas
// de mensagens (as mais recentes primeiro, as anteriores sob demanda).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  colocarConversa, colocarMensagem, comparar, confere, juntarAnteriores, juntarPaginas, limparBusca, linhaDoTempo, trocarRecentes,
  type Filtros, type Item, type Linha,
} from '../../src/products/crm/frontend/atendimento/caixaDeEntrada'
import type { Message, Note } from '../../src/products/crm/frontend/data'

const f = (x: Partial<Filtros> = {}): Filtros => ({ situacao: 'abertas', deQuem: 'todas', ordem: 'recentes', canal: null, etiqueta: null, pasta: null, busca: '', ...x })
let n = 0
const conversa = (x: Partial<Linha> = {}): Linha => ({
  id: `c${String(++n).padStart(3, '0')}`, number: n, priority: 'nenhuma', status: 'aberta', assignee: null, last_message_at: '2026-12-09T10:00:00Z', last_inbound_at: null, last_preview: 'Oi',
  unread: 0, contact_id: 'k1', channel_id: 'ch1', contact: { id: 'k1', name: 'Maria Silva', phone: '+5511988887777', email: null }, channel: null, tags: [], folders: [], ...x,
})
const msg = (id: string, at: string, x: Partial<Message> = {}): Message => ({
  id, direction: 'entrada', kind: 'texto', body: id, media_path: null, media_mime: null, media_name: null, status: 'recebida', error: null, sent_by: null, created_at: at, ...x,
})
const nota = (id: string, at: string): Note => ({ id, body: id, author: null, created_at: at })
const ids = (itens: Item[]) => itens.map(i => i.message?.id ?? i.note!.id)
const hora = (h: number) => `2026-12-09T${String(h).padStart(2, '0')}:00:00Z`

test('filtros: situação, canal, etiqueta, de quem e busca por nome, telefone ou mensagem', () => {
  const c = conversa({ assignee: 'ana', tags: ['t1'], last_preview: 'Quero o boleto' })
  assert.equal(confere(c, f(), 'ana'), true)
  assert.equal(confere(c, f({ situacao: 'encerradas' }), 'ana'), false)
  assert.equal(confere(c, f({ situacao: 'todas' }), 'ana'), true)
  assert.equal(confere(c, f({ canal: 'ch2' }), 'ana'), false)
  assert.equal(confere(c, f({ etiqueta: 't1' }), 'ana'), true)
  assert.equal(confere(c, f({ etiqueta: 't2' }), 'ana'), false)
  assert.equal(confere(c, f({ deQuem: 'minhas' }), 'ana'), true)
  assert.equal(confere(c, f({ deQuem: 'minhas' }), 'bia'), false)
  assert.equal(confere(c, f({ deQuem: 'sem' }), 'ana'), false)
  assert.equal(confere(c, f({ busca: 'maria' }), 'ana'), true)
  assert.equal(confere(c, f({ busca: 'BOLETO' }), 'ana'), true)
  assert.equal(confere(c, f({ busca: '98888' }), 'ana'), true)
  assert.equal(confere(c, f({ busca: 'pix' }), 'ana'), false)
})

test('pastas e prioridade: a pasta filtra só as conversas dela; "prioridade" põe as urgentes primeiro', () => {
  const vip = conversa({ folders: ['p1', 'p2'] })
  assert.equal(confere(vip, f({ pasta: 'p2' }), null), true)
  assert.equal(confere(vip, f({ pasta: 'p3' }), null), false)
  assert.equal(confere(conversa(), f({ pasta: 'p1' }), null), false)
  const urgente = conversa({ priority: 'urgente', last_message_at: hora(8) }), baixa = conversa({ priority: 'baixa', last_message_at: hora(11) })
  const nova = conversa({ last_message_at: hora(12) }), alta = conversa({ priority: 'alta', last_message_at: hora(9) })
  assert.deepEqual([nova, baixa, alta, urgente].sort(comparar('prioridade')).map(c => c.id), [urgente.id, alta.id, baixa.id, nova.id])
  const lista = colocarConversa([alta, baixa], urgente.id, urgente, f({ ordem: 'prioridade' }), null, true)
  assert.equal(lista[0].id, urgente.id, 'conversa que vira urgente sobe para o topo')
})

test('a busca não quebra o filtro do banco: tira vírgula, parênteses, aspas e curingas', () => {
  assert.equal(limparBusca(' Silva, (Maria) "x"* 50% _a '), 'Silva Maria x 50 a')
  assert.equal(limparBusca('a'.repeat(200)).length, 80)
})

test('ordem: recentes, antigas e não lidas primeiro; empate pelo id', () => {
  const a = conversa({ id: 'a', last_message_at: hora(9) }), b = conversa({ id: 'b', last_message_at: hora(11), unread: 0 })
  const c = conversa({ id: 'c', last_message_at: hora(10), unread: 3 }), d = conversa({ id: 'd', last_message_at: hora(10) })
  assert.deepEqual([a, b, c, d].sort(comparar('recentes')).map(x => x.id), ['b', 'd', 'c', 'a'])
  assert.deepEqual([a, b, c, d].sort(comparar('antigas')).map(x => x.id), ['a', 'c', 'd', 'b'])
  assert.deepEqual([a, b, c, d].sort(comparar('nao_lidas')).map(x => x.id), ['c', 'b', 'd', 'a'])
})

test('tempo real: conversa sobe ao receber mensagem, sai quando deixa de bater com o filtro e some quando é apagada', () => {
  const lista = [conversa({ id: 'a', last_message_at: hora(12) }), conversa({ id: 'b', last_message_at: hora(11) }), conversa({ id: 'c', last_message_at: hora(10) })]
  const subiu = colocarConversa(lista, 'c', { ...lista[2], last_message_at: hora(13), unread: 1 }, f(), 'ana', true)
  assert.deepEqual(subiu.map(x => x.id), ['c', 'a', 'b'])
  assert.equal(subiu[0].unread, 1)
  assert.deepEqual(colocarConversa(lista, 'a', { ...lista[0], status: 'fechada' }, f(), 'ana', true).map(x => x.id), ['b', 'c'])
  assert.deepEqual(colocarConversa(lista, 'b', null, f(), 'ana', true).map(x => x.id), ['a', 'c'])
  const nova = conversa({ id: 'n', last_message_at: hora(14) })
  assert.deepEqual(colocarConversa(lista, 'n', nova, f(), 'ana', true).map(x => x.id), ['n', 'a', 'b', 'c'])
})

test('tempo real: conversa que cairia depois do que já foi carregado espera a próxima página', () => {
  const lista = [conversa({ id: 'a', last_message_at: hora(12) }), conversa({ id: 'b', last_message_at: hora(11) })]
  const antiga = conversa({ id: 'z', last_message_at: hora(1) })
  assert.deepEqual(colocarConversa(lista, 'z', antiga, f(), 'ana', false).map(x => x.id), ['a', 'b'])
  assert.deepEqual(colocarConversa(lista, 'z', antiga, f(), 'ana', true).map(x => x.id), ['a', 'b', 'z'])
})

test('páginas da lista se juntam sem repetir conversa', () => {
  const p1 = [conversa({ id: 'a', last_message_at: hora(12) }), conversa({ id: 'b', last_message_at: hora(11) })]
  const p2 = [conversa({ id: 'b', last_message_at: hora(11) }), conversa({ id: 'c', last_message_at: hora(10) })]
  assert.deepEqual(juntarPaginas(p1, p2, 'recentes').map(x => x.id), ['a', 'b', 'c'])
})

test('chat: mensagens e notas em ordem; as recentes trocam o fim e as antigas carregadas ficam', () => {
  const tela = linhaDoTempo([msg('m1', hora(1)), msg('m2', hora(2)), msg('m3', hora(3)), msg('m4', hora(4))], [nota('n1', hora(2))])
  assert.deepEqual(ids(tela), ['m1', 'm2', 'n1', 'm3', 'm4'])
  // Busca de novo a partir de m3: m4 mudou de status, chegaram m5 e uma nota.
  const recentes = linhaDoTempo([msg('m3', hora(3)), msg('m4', hora(4), { status: 'lida' }), msg('m5', hora(5))], [nota('n2', hora(5))])
  const depois = trocarRecentes(tela, recentes, hora(3))
  assert.deepEqual(ids(depois), ['m1', 'm2', 'n1', 'm3', 'm4', 'm5', 'n2'])
  assert.equal(depois.find(i => i.message?.id === 'm4')!.message!.status, 'lida')
  // Conversa curta (veio inteira): troca tudo.
  assert.deepEqual(ids(trocarRecentes(tela, linhaDoTempo([msg('m1', hora(1))], []), null)), ['m1'])
})

test('chat: página anterior entra no começo, sem repetir a mensagem da fronteira', () => {
  const tela = linhaDoTempo([msg('m50', hora(10)), msg('m51', hora(11))], [])
  const anteriores = linhaDoTempo([msg('m48', hora(8)), msg('m49', hora(9)), msg('m50', hora(10))], [nota('n0', hora(8))])
  assert.deepEqual(ids(juntarAnteriores(tela, anteriores)), ['m48', 'n0', 'm49', 'm50', 'm51'])
})

test('chat em tempo real: mensagem nova entra no lugar dela e status novo troca a mensagem', () => {
  const tela = linhaDoTempo([msg('m1', hora(1)), msg('m2', hora(2), { direction: 'saida', status: 'enviada' })], [])
  assert.deepEqual(ids(colocarMensagem(tela, msg('m3', hora(3)))), ['m1', 'm2', 'm3'])
  const lida = colocarMensagem(tela, msg('m2', hora(2), { direction: 'saida', status: 'lida' }))
  assert.deepEqual(ids(lida), ['m1', 'm2'])
  assert.equal(lida[1].message!.status, 'lida')
})

test('conversa com 600 mensagens: a primeira página são as 50 mais recentes, e voltar 11 páginas chega na primeira', () => {
  const todas = Array.from({ length: 600 }, (_, i) => msg(`m${String(i).padStart(3, '0')}`, new Date(Date.UTC(2026, 11, 1) + i * 60000).toISOString()))
  // O mesmo recorte das consultas: as mais recentes até `ate` (inclusive), em ordem.
  const pagina = (ate?: string) => {
    const ate_ = ate ?? '9999'
    const recorte = todas.filter(m => m.created_at <= ate_).slice(-50)
    return { itens: linhaDoTempo(recorte, []), desde: recorte.length === 50 ? recorte[0].created_at : null }
  }
  const primeira = pagina()
  assert.equal(primeira.itens.at(-1)!.message!.id, 'm599')
  assert.equal(primeira.itens[0].message!.id, 'm550')
  let tela = primeira.itens, inicio = primeira.desde, voltas = 0
  while (inicio) { const p = pagina(inicio); tela = juntarAnteriores(tela, p.itens); inicio = p.desde; voltas++ }
  assert.equal(tela.length, 600)
  assert.equal(tela[0].message!.id, 'm000')
  assert.ok(voltas <= 13, `voltas: ${voltas}`)
})
