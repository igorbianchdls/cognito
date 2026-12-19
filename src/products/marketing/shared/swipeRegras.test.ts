import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatoDosArquivos, linkValido, MSG_CARROSSEL, MSG_DATAS, MSG_LINK, MSG_TAMANHO, MSG_TIPO, problemaArquivos, problemaCampos } from './swipeRegras'

const mb = 1024 * 1024
test('Swipe File: arquivos aceitos e recusados', () => {
  assert.equal(problemaArquivos([{ type: 'video/mp4', size: 10 * mb }]), '')
  assert.equal(problemaArquivos([{ type: 'image/png', size: mb }, { type: 'image/jpeg', size: mb }]), '')
  assert.equal(problemaArquivos([]), 'Escolha o vídeo ou as imagens do anúncio.')
  assert.equal(problemaArquivos([{ type: 'text/plain', size: 10 }]), MSG_TIPO)
  assert.equal(problemaArquivos([{ type: 'video/mp4', size: 501 * mb }]), MSG_TAMANHO)
  assert.equal(problemaArquivos([{ type: 'image/png', size: mb }, { type: 'video/mp4', size: mb }]), MSG_CARROSSEL)
  assert.match(problemaArquivos(Array.from({ length: 11 }, () => ({ type: 'image/png', size: 1 }))), /até 10 arquivos/)
})

test('Swipe File: links e datas', () => {
  assert.equal(linkValido(''), true); assert.equal(linkValido('https://a.com'), true); assert.equal(linkValido('ftp://a.com'), false); assert.equal(linkValido('isso não é link'), false)
  assert.equal(problemaCampos({ link_destino: 'https://loja.com', iniciado_em: '2026-12-01', encerrado_em: '2026-12-10' }), '')
  assert.equal(problemaCampos({ link_origem: 'javascript:alert(1)' }), MSG_LINK)
  assert.equal(problemaCampos({ iniciado_em: '2026-12-10', encerrado_em: '2026-12-01' }), MSG_DATAS)
  assert.equal(problemaCampos({ iniciado_em: '2026-13-40' }), 'Data inválida.')
})

test('Swipe File: formato pelos arquivos', () => {
  assert.equal(formatoDosArquivos(['video']), 'video')
  assert.equal(formatoDosArquivos(['imagem']), 'imagem')
  assert.equal(formatoDosArquivos(['imagem', 'imagem']), 'carrossel')
})
