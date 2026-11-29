// Markdown ⇄ blocos: o que a API, o CLI e o conector escrevem vira os blocos certos, e a leitura volta a ser o mesmo
// Markdown (ida e volta estáveis), inclusive com os blocos próprios das Notas e as menções.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { blocosParaMarkdown, markdownParaBlocos, markdownParaInline } from './markdown'

const tipos = (md: string) => markdownParaBlocos(md).map(b => b.type)
const PAG = '0b6f3a1e-8c2d-4f5a-9b7e-1a2b3c4d5e6f'

describe('Markdown → blocos', () => {
  test('títulos, parágrafos, listas, tarefas, citação, divisória', () => {
    assert.deepEqual(tipos('# Título\n\nUm parágrafo\ncom duas linhas.\n\n- um\n- dois\n\n1. a\n2. b\n\n- [ ] fazer\n- [x] feito\n\n> citado\n> e mais\n\n---'),
      ['heading', 'paragraph', 'bulletListItem', 'bulletListItem', 'numberedListItem', 'numberedListItem', 'checkListItem', 'checkListItem', 'quote', 'divider'])
    const [h, p] = markdownParaBlocos('## Sub\n\nlinha 1\nlinha 2')
    assert.deepEqual(h.props, { level: 2 }); assert.deepEqual(p.content, [{ type: 'text', text: 'linha 1\nlinha 2', styles: {} }])
    assert.deepEqual(markdownParaBlocos('- [x] ok')[0].props, { checked: true })
  })
  test('listas aninhadas viram filhos', () => {
    const [a] = markdownParaBlocos('- pai\n  - filho\n    - neto\n  - filho 2')
    assert.equal(a.children!.length, 2); assert.equal(a.children![0].children![0].type, 'bulletListItem')
  })
  test('código, tabela, imagem', () => {
    const [c, t, img] = markdownParaBlocos('```ts\nconst a = 1\n  // recuo\n```\n\n| Nome | Valor |\n|---|---|\n| a | **1** |\n\n![logo](https://x.com/a.png)')
    assert.deepEqual(c.props, { language: 'ts' }); assert.equal((c.content as { text: string }[])[0].text, 'const a = 1\n  // recuo')
    assert.equal(t.type, 'table'); const rows = (t.content as { rows: { cells: { content: unknown[] }[] }[] }).rows
    assert.equal(rows.length, 2); assert.deepEqual(rows[1].cells[1].content, [{ type: 'text', text: '1', styles: { bold: true } }])
    assert.deepEqual(img, { type: 'image', props: { url: 'https://x.com/a.png', caption: 'logo' } })
  })
  test('estilos, links e menções no texto', () => {
    assert.deepEqual(markdownParaInline('**negrito** e *itálico*, ~~tachado~~, `código` e <u>sub</u>'), [
      { type: 'text', text: 'negrito', styles: { bold: true } }, { type: 'text', text: ' e ', styles: {} }, { type: 'text', text: 'itálico', styles: { italic: true } },
      { type: 'text', text: ', ', styles: {} }, { type: 'text', text: 'tachado', styles: { strike: true } }, { type: 'text', text: ', ', styles: {} },
      { type: 'text', text: 'código', styles: { code: true } }, { type: 'text', text: ' e ', styles: {} }, { type: 'text', text: 'sub', styles: { underline: true } }])
    assert.deepEqual(markdownParaInline('veja [o site](https://otto.com.br)'), [{ type: 'text', text: 'veja ', styles: {} }, { type: 'link', href: 'https://otto.com.br', content: [{ type: 'text', text: 'o site', styles: {} }] }])
    assert.deepEqual(markdownParaInline(`[Plano](/notas/${PAG}) com @[Ana](otto://pessoa/user_1)`), [
      { type: 'mencao', props: { paginaId: PAG, titulo: 'Plano', icone: '' } }, { type: 'text', text: ' com ', styles: {} }, { type: 'pessoa', props: { userId: 'user_1', nome: 'Ana' } }])
    assert.deepEqual(markdownParaInline('2 * 3 = 6 e a_b_c'), [{ type: 'text', text: '2 * 3 = 6 e a_b_c', styles: {} }], 'asterisco solto e sublinhado no meio da palavra ficam como texto')
    assert.deepEqual(markdownParaInline('\\*não é itálico\\*'), [{ type: 'text', text: '*não é itálico*', styles: {} }])
  })
  test('blocos das Notas: destaque, abre e fecha, colunas, base, incorporar, arquivo', () => {
    const bs = markdownParaBlocos(`<aside icone="⚠️" cor="amarelo">Cuidado **aqui**</aside>\n\n<details><summary>Mais</summary>\n  escondido\n</details>\n\n<colunas>\n<coluna>\nesquerda\n</coluna>\n<coluna>\n- direita\n</coluna>\n</colunas>\n\n<base id="${PAG}"/>\n\n<incorporar url="https://youtu.be/x"/>\n\n<arquivo url="/api/notas/arquivos/a.pdf" nome="a.pdf"/>`)
    assert.deepEqual(bs.map(b => b.type), ['destaque', 'toggleListItem', 'colunas', 'base', 'incorporar', 'file'])
    assert.deepEqual(bs[0].props, { icone: '⚠️', cor: 'amarelo' }); assert.equal(bs[1].children![0].type, 'paragraph')
    assert.deepEqual(bs[2].children!.map(c => c.children![0].type), ['paragraph', 'bulletListItem'])
    assert.deepEqual(bs[3].props, { baseId: PAG }); assert.deepEqual(bs[5].props, { url: '/api/notas/arquivos/a.pdf', name: 'a.pdf' })
  })
  test('texto vazio ou só espaços não cria blocos', () => { assert.deepEqual(markdownParaBlocos(''), []); assert.deepEqual(markdownParaBlocos('\n  \n'), []) })
})

describe('blocos → Markdown (ida e volta)', () => {
  const ida = (md: string) => blocosParaMarkdown(markdownParaBlocos(md))
  for (const md of [
    '# Título\n\nUm **parágrafo** com *estilo* e `código`.',
    '- um\n  - filho\n- dois',
    '1. a\n2. b',
    '- [ ] fazer\n- [x] feito',
    '> citado',
    '```ts\nconst a = 1\n```',
    '| Nome | Valor |\n| --- | --- |\n| a | 1 |',
    '![logo](https://x.com/a.png)',
    `Veja [Plano](/notas/${PAG}) e @[Ana](otto://pessoa/user_1).`,
    '<aside icone="💡" cor="cinza">Dica</aside>',
    '<details><summary>Mais</summary>\n  escondido\n</details>',
    '<colunas>\n<coluna>\nesquerda\n</coluna>\n<coluna>\ndireita\n</coluna>\n</colunas>',
    '---',
    'Texto com \\*asterisco\\* e \\[colchetes\\]',
  ]) test(md.split('\n')[0].slice(0, 40), () => { assert.equal(ida(md), md); assert.equal(ida(ida(md)), md) })

  test('blocos completos do editor (com props e ids) e cores que não cabem em Markdown', () => {
    const md = blocosParaMarkdown([
      { id: 'a', type: 'heading', props: { level: 2, textColor: 'red', backgroundColor: 'default', textAlignment: 'left', isToggleable: false }, content: [{ type: 'text', text: 'Olá', styles: { textColor: 'red' } }], children: [] },
      { id: 'b', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'linha\nquebrada', styles: {} }], children: [] },
    ])
    assert.equal(md, '## Olá\n\nlinha  \nquebrada')
  })
})
