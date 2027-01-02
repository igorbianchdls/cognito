import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canIssue, contractLabel, currentNote, notesInEnvironment, saleFiscalStatus, saleHeaderDiscount, saleNoteSlots, type SaleNote } from '../shared/saleNotes'

const note = (id: number, tipo: SaleNote['tipo'], status: string): SaleNote => ({ id: String(id), tipo, status, numero: status === 'emitida' ? String(id) : null, modo: 'real', erro: null })

test('a venda pede uma nota por tipo de item; a mista pede as duas', () => {
  assert.deepEqual(saleNoteSlots({ tem_produto: true }, []).map(slot => slot.kind), ['produto'])
  assert.deepEqual(saleNoteSlots({ tem_servico: true }, []).map(slot => slot.kind), ['servico'])
  const mista = saleNoteSlots({ tem_produto: true, tem_servico: true }, [note(9, 'nfse', 'emitida')])
  assert.deepEqual(mista.map(slot => [slot.kind, slot.note?.id ?? null, canIssue(slot)]), [['produto', null, true], ['servico', '9', false]])
})

test('vale a nota emitida; cancelada só quando não há outra, e aí dá para emitir de novo', () => {
  const notas = [note(3, 'nfce', 'cancelada'), note(2, 'nfe', 'emitida'), note(1, 'nfe', 'falha')]
  assert.equal(currentNote(notas, 'produto')?.id, '2')
  assert.equal(currentNote([note(3, 'nfe', 'cancelada')], 'produto')?.id, '3')
  assert.equal(canIssue(saleNoteSlots({ tem_produto: true }, [note(3, 'nfe', 'cancelada')])[0]), true)
  assert.equal(canIssue(saleNoteSlots({ tem_produto: true }, [note(3, 'nfe', 'falha')])[0]), false, 'nota recusada se corrige, não se cria outra')
})

test('venda só de serviços mostra a situação da NFS-e, inclusive nas vendas antigas', () => {
  assert.equal(saleFiscalStatus('nao_emitida', { tem_servico: true }, [note(1, 'nfse', 'emitida')]), 'emitida')
  assert.equal(saleFiscalStatus('emitida', { tem_produto: true, tem_servico: true }, [note(1, 'nfse', 'falha')]), 'emitida')
})

test('parcela do contrato na lista', () => {
  assert.equal(contractLabel({ id: '1', numero: 'C1', ciclo: 2, ciclos: 12 }), 'Contrato 2 de 12')
  assert.equal(contractLabel({ id: '1', numero: 'C1', ciclo: 3, ciclos: null }), 'Contrato 3 de indeterm.')
})

test('desconto da venda inteira: o que falta tirar dos itens, sem contar o frete', () => {
  const itens = [{ quantidade: 2, valor_unitario: 50, desconto: 5 }, { quantidade: 1, valor_unitario: 200, desconto: 0 }]
  assert.equal(saleHeaderDiscount(itens, 265.5 + 10, 10), 29.5)
  assert.equal(saleHeaderDiscount(itens, 295, 0), 0)
})

test('nota de teste não conta com a empresa em produção; rascunho de produção não conta em homologação', () => {
  const em = (id: number, status: string, ambiente: string, modo: SaleNote['modo'] = 'real'): SaleNote => ({ ...note(id, 'nfe', status), ambiente, modo })
  const notas = [em(5, 'rascunho', 'producao'), em(4, 'emitida', 'producao'), em(3, 'emitida', 'homologacao'), em(2, 'emitida', 'homologacao', 'simulacao')]
  const ids = (ambiente: string | null) => notesInEnvironment(notas, ambiente).map(item => item.id)
  assert.deepEqual(ids('producao'), ['5', '4'])
  assert.deepEqual(ids('homologacao'), ['4', '3', '2'])
  assert.deepEqual(ids(null), ['5', '4', '3', '2'])
})
