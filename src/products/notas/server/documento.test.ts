// Edição do documento colaborativo no servidor: acrescentar, substituir e trocar tudo, e o principal — o que a API
// escreve se funde com o que alguém está escrevendo na tela ao mesmo tempo, sem perder nada de nenhum dos dois.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { blocosDoDocumento, editarDocumento } from './documento'
import { blocosParaMarkdown, markdownParaBlocos } from '../shared/markdown'
import { deBase64, paraBase64 } from '../shared/colaboracao'

const md = async (estado: string) => blocosParaMarkdown(await blocosDoDocumento(estado, []))

describe('documento colaborativo no servidor', () => {
  test('página nova: o texto toma o lugar do parágrafo vazio; depois acrescenta no fim, no início e depois de um bloco', async () => {
    let r = await editarDocumento(null, [], { tipo: 'acrescentar', blocos: markdownParaBlocos('# Plano\n\nPrimeiro parágrafo.') })
    assert.equal(await md(r.estado), '# Plano\n\nPrimeiro parágrafo.')
    r = await editarDocumento(r.estado, r.conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('- item final') })
    r = await editarDocumento(r.estado, r.conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('Logo no início'), noInicio: true })
    const titulo = (r.conteudo as { id: string; type: string }[]).find(b => b.type === 'heading')!.id
    r = await editarDocumento(r.estado, r.conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('> depois do título'), depoisDe: titulo })
    assert.equal(await md(r.estado), 'Logo no início\n\n# Plano\n\n> depois do título\n\nPrimeiro parágrafo.\n\n- item final')
  })
  test('substituir blocos seguidos e trocar tudo', async () => {
    let r = await editarDocumento(null, [], { tipo: 'acrescentar', blocos: markdownParaBlocos('a\n\nb\n\nc\n\nd') })
    const ids = (r.conteudo as { id: string }[]).map(b => b.id)
    r = await editarDocumento(r.estado, r.conteudo, { tipo: 'substituir_blocos', ids: [ids[1], ids[2]], blocos: markdownParaBlocos('**B e C**') })
    assert.equal(await md(r.estado), 'a\n\n**B e C**\n\nd')
    await assert.rejects(editarDocumento(r.estado, r.conteudo, { tipo: 'substituir_blocos', ids: [ids[0], ids[3]], blocos: [] }), /seguidos/)
    await assert.rejects(editarDocumento(r.estado, r.conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('x'), depoisDe: 'nao-existe' }), /não encontrado/)
    r = await editarDocumento(r.estado, r.conteudo, { tipo: 'trocar_tudo', blocos: markdownParaBlocos('novo') })
    assert.equal(await md(r.estado), 'novo')
  })
  test('ao mesmo tempo: a pessoa escreve na tela e a API acrescenta — os dois textos ficam', async () => {
    const inicial = await editarDocumento(null, [], { tipo: 'acrescentar', blocos: markdownParaBlocos('Comum') })
    // A tela abre a página (mesmo estado), escreve no parágrafo existente…
    const tela = new Y.Doc(); Y.applyUpdate(tela, deBase64(inicial.estado))
    const texto = ((tela.getXmlFragment('conteudo').get(0) as Y.XmlElement).get(0) as Y.XmlElement).get(0) as Y.XmlElement
    const xmlTexto = texto.get(0) as Y.XmlText
    tela.transact(() => xmlTexto.insert(xmlTexto.length, ' editado na tela'))
    // …enquanto a API acrescenta a partir do estado que estava salvo.
    const api = await editarDocumento(inicial.estado, inicial.conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('- vindo da API') })
    // O servidor funde (como em atualizarPagina) e a tela aplica o estado devolvido.
    const fundido = paraBase64(Y.mergeUpdates([deBase64(api.estado), Y.encodeStateAsUpdate(tela)]))
    assert.equal(await md(fundido), 'Comum editado na tela\n\n- vindo da API')
    Y.applyUpdate(tela, deBase64(fundido))
    assert.equal(await md(paraBase64(Y.encodeStateAsUpdate(tela))), 'Comum editado na tela\n\n- vindo da API')
  })
  test('página que só tinha conteúdo salvo (nunca aberta no editor colaborativo) é semeada como a tela semeia', async () => {
    const conteudo = [{ id: 'x1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'antigo', styles: {} }], children: [] }]
    const r = await editarDocumento(null, conteudo, { tipo: 'acrescentar', blocos: markdownParaBlocos('novo') })
    assert.equal(await md(r.estado), 'antigo\n\nnovo')
    assert.equal((r.conteudo as { id: string }[])[0].id, 'x1', 'os ids dos blocos existentes se mantêm')
  })
  test('blocos das Notas passam pelo documento (destaque, menção, colunas, base)', async () => {
    const texto = '<aside icone="⚠️" cor="amarelo">Cuidado com [Plano](/notas/0b6f3a1e-8c2d-4f5a-9b7e-1a2b3c4d5e6f)</aside>\n\n<colunas>\n<coluna>\nesq\n</coluna>\n<coluna>\ndir\n</coluna>\n</colunas>\n\n<base id="0b6f3a1e-8c2d-4f5a-9b7e-1a2b3c4d5e6f"/>'
    const r = await editarDocumento(null, [], { tipo: 'acrescentar', blocos: markdownParaBlocos(texto) })
    assert.equal(await md(r.estado), texto)
  })
})
