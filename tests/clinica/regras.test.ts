// Regras da Clínica sem banco: datas e fuso, horários livres, fichas, planilha, divisão de valores e o XML do lote.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import * as r from '../../src/products/clinica/shared/regras'
import { dividir } from '../../src/products/clinica/server/financeiro/cobranca'
import { faltasDoLote, xmlDoLote, type LoteTiss } from '../../src/products/clinica/server/convenios/tiss'
import { canonico } from '../../src/products/clinica/server/prontuario/prontuario'

const SP = 'America/Sao_Paulo'
test('CPF, telefone e idade', () => {
  assert.ok(r.cpfValido('529.982.247-25')); assert.ok(!r.cpfValido('529.982.247-26')); assert.ok(!r.cpfValido('111.111.111-11'))
  assert.equal(r.telefone('(11) 98765-4321'), '5511987654321'); assert.equal(r.telefone('+1 415 555 0100'), '14155550100'); assert.equal(r.telefone('123'), null)
  assert.equal(r.telefone('(55) 99876-5432'), '5555998765432', 'DDD 55 não é o código do país')
  assert.equal(r.idade('2000-12-25', '2026-12-24'), '25 anos'); assert.equal(r.idade('2026-01-10', '2026-12-25'), '11 meses')
})
test('o dia e a hora valem no fuso da unidade', () => {
  assert.equal(r.instante('2026-12-28', '09:00', SP).toISOString(), '2026-12-28T12:00:00.000Z')
  assert.equal(r.instante('2026-12-28', '09:00', 'America/Manaus').toISOString(), '2026-12-28T13:00:00.000Z')
  assert.equal(r.diaLocal('2026-12-29T02:30:00Z', SP), '2026-12-28')
})
test('horários livres: grade, ocupados, validade e antecedência', () => {
  const base = { dia: '2026-12-28', fuso: SP, duracao: 30, horarios: [{ dia_semana: 1, inicio: '09:00:00', fim: '11:00:00' }], ocupados: [] as r.Intervalo[] }
  const horas = (o: Partial<typeof base> & { aPartirDe?: Date } = {}) => r.horariosLivres({ ...base, ...o }).map(h => r.horaLocal(h, SP))
  assert.deepEqual(horas(), ['09:00', '09:30', '10:00', '10:30'])
  assert.deepEqual(horas({ ocupados: [{ inicio: '2026-12-28T12:15:00Z', fim: '2026-12-28T12:45:00Z' }] }), ['09:45', '10:15'])
  assert.deepEqual(horas({ duracao: 50 }), ['09:00', '09:50'])
  assert.deepEqual(horas({ aPartirDe: r.instante('2026-12-28', '10:00', SP) }), ['10:00', '10:30'])
  assert.deepEqual(horas({ dia: '2026-12-29' }), [])
  assert.deepEqual(r.horariosLivres({ ...base, horarios: [{ ...base.horarios[0], vale_ate: '2026-12-27' }] }), [])
})
test('fichas: modelo e respostas', () => {
  assert.ok('erro' in r.conferirCampos([{ rotulo: 'Fuma?', tipo: 'opcao', opcoes: ['Sim'] }]))
  const m = r.conferirCampos([{ rotulo: 'Fuma?', tipo: 'sim_nao', obrigatorio: true }, { chave: 'c1', rotulo: 'Peso', tipo: 'numero' }]); assert.ok('campos' in m)
  if (!('campos' in m)) return
  assert.equal(new Set(m.campos.map(c => c.chave)).size, 2)
  assert.ok('respostas' in r.conferirRespostas(m.campos, {}, false)); assert.ok('erro' in r.conferirRespostas(m.campos, {}, true))
  assert.deepEqual(r.conferirRespostas(m.campos, { [m.campos[0].chave]: false, estranho: 1 }, true), { respostas: { [m.campos[0].chave]: false } })
})
test('planilha: separador, aspas, acentos e datas', () => {
  const l = r.lerCsv('\uFEFFNome;Data de Nascimento;CPF\r\n"Silva; Ana";31/12/1990;529.982.247-25\r\n\r\n"Diz ""oi""";;')
  assert.equal(l.length, 3); assert.equal(l[1][0], 'Silva; Ana'); assert.equal(l[2][0], 'Diz "oi"')
  assert.deepEqual(r.acharColunas(['Nome Completo', 'Endereço', 'E-mail']), { nome: 0, logradouro: 1, email: 2 })
  assert.equal(r.dataDaPlanilha('31/12/1990'), '1990-12-31'); assert.equal(r.dataDaPlanilha('31/02/1990'), null)
})
test('situações, valores e texto único', () => {
  assert.ok(r.podeMudarStatus('agendado', 'confirmado')); assert.ok(!r.podeMudarStatus('concluido', 'agendado')); assert.ok(!r.podeMudarStatus('agendado', 'concluido'))
  for (const [t, p] of [[100, [1, 1, 1]], [0.05, [10, 1]], [999.99, [3, 7, 5]]] as [number, number[]][]) assert.equal(Math.round(dividir(t, p).reduce((a, b) => a + b, 0) * 100), Math.round(t * 100))
  assert.equal(canonico({ b: 1, a: [{ y: 'x', x: null }] }), canonico({ a: [{ x: null, y: 'x' }], b: 1 }))
})
test('XML do lote: hash dos valores, acentos, escape e nada de CID', () => {
  const lote: LoteTiss = { numero: 7, tipo: 'sp_sadt', registro_ans: '123456', codigo_prestador: '99', nome_prestador: 'Clínica São João & Cia', cnes: null, guias: [{ numero: 1, tipo: 'sp_sadt', carteirinha: '0001', numero_operadora: null, senha: 'S1', data_atendimento: '2026-12-28',
    profissional: { nome: 'Dra. Ana — Souza', conselho: 'CRM', registro: '1234', uf: 'SP', cbo: '225125' }, itens: [{ codigo_tuss: '40301630', descricao: 'Glicose', quantidade: 3, valor_unitario: 10.1 }] }] }
  assert.deepEqual(faltasDoLote(lote), []); assert.equal(faltasDoLote({ ...lote, registro_ans: '' }).length, 1)
  const x = xmlDoLote(lote, { data: '2026-12-28', hora: '10:00:00' })
  assert.match(x, /São João &amp; Cia/); assert.match(x, /<ans:valorTotalGeral>30\.30</); assert.doesNotMatch(x, /CID>|diagnostico/)
  const [corpo, hash] = [x.slice(x.indexOf('<ans:cabecalho>'), x.indexOf('<ans:epilogo>')), /<ans:hash>([0-9a-f]{32})</.exec(x)![1]]
  assert.equal(createHash('md5').update(Buffer.from(corpo.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'), 'latin1')).digest('hex'), hash)
  for (const m of x.matchAll(/<ans:([\w-]+)>/g)) assert.ok(x.includes(`</ans:${m[1]}>`))
})
