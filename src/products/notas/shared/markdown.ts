// Markdown ⇄ blocos do editor das Notas (formato do BlockNote), para a API, o CLI e o conector: quem integra escreve e lê
// Markdown, e as Notas guardam blocos. Puro (sem DOM nem editor) para rodar no servidor e nos testes.
//
// Além do Markdown comum (títulos, listas, tarefas "- [ ]", citação, código, tabela, imagem, divisória, negrito,
// itálico, tachado, código, links), os blocos próprios das Notas têm uma forma curta:
//   <aside icone="💡" cor="cinza">texto</aside>        destaque
//   <details><summary>título</summary> … </details>    bloco que abre e fecha
//   <colunas> <coluna> … </coluna> … </colunas>        colunas lado a lado
//   <base id="…"/>  <incorporar url="…"/>  <botao rotulo="…"/>  <arquivo url="…" nome="…"/>  <video url="…"/>  <audio url="…"/>
//   [Título](/notas/<id>)                              menção a outra página
//   @[Nome](otto://pessoa/<id>)                        menção a uma pessoa
// Cores de texto e de fundo não existem em Markdown: ficam de fora na leitura e não podem ser escritas.

type Estilos = Partial<Record<'bold' | 'italic' | 'underline' | 'strike' | 'code', boolean>> & Record<string, unknown>
export type Inline =
  | { type: 'text'; text: string; styles: Estilos }
  | { type: 'link'; href: string; content: { type: 'text'; text: string; styles: Estilos }[] }
  | { type: 'mencao'; props: { paginaId: string; titulo: string; icone: string } }
  | { type: 'pessoa'; props: { userId: string; nome: string } }
export type Bloco = { id?: string; type: string; props?: Record<string, unknown>; content?: unknown; children?: Bloco[] }

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const MENCAO = new RegExp(`^(?:/notas/|otto://pagina/)(${UUID})$`, 'i')
const PESSOA = /^otto:\/\/pessoa\/([^)\s]+)$/

// ---------------------------------------------------------------- blocos → Markdown

const escapar = (s: string) => s.replace(/([\\`*_~[\]<>|])/g, '\\$1')
const atributo = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')

function inlineParaMd(conteudo: unknown): string {
  if (typeof conteudo === 'string') return escapar(conteudo)
  if (!Array.isArray(conteudo)) return ''
  return (conteudo as Inline[]).map(i => {
    if (i.type === 'text') return estilizar(escapar(i.text).replace(/\n/g, '  \n'), i.styles ?? {}, i.text)
    if (i.type === 'link') return `[${i.content.map(t => estilizar(escapar(t.text), t.styles ?? {}, t.text)).join('')}](${i.href})`
    if (i.type === 'mencao') return `[${escapar(i.props.titulo || 'Sem título')}](/notas/${i.props.paginaId})`
    if (i.type === 'pessoa') return `@[${escapar(i.props.nome || 'Pessoa')}](otto://pessoa/${i.props.userId})`
    return ''
  }).join('')
}
function estilizar(texto: string, s: Estilos, cru: string) {
  if (!texto) return ''
  if (s.code) return '`' + cru.replace(/`/g, 'ˋ') + '`'
  // Espaços nas pontas ficam fora das marcas (senão o Markdown não reconhece).
  const [, antes, meio, depois] = /^(\s*)([\s\S]*?)(\s*)$/.exec(texto)!
  if (!meio) return texto
  let r = meio
  if (s.strike) r = `~~${r}~~`
  if (s.italic) r = `*${r}*`
  if (s.bold) r = `**${r}**`
  if (s.underline) r = `<u>${r}</u>`
  return antes + r + depois
}

function celulaParaMd(c: unknown) {
  const conteudo = c && typeof c === 'object' && !Array.isArray(c) && 'content' in (c as object) ? (c as { content: unknown }).content : c
  return inlineParaMd(conteudo).replace(/\n/g, ' ')
}

/** Os blocos de uma página em Markdown (o que não cabe em Markdown, como cores, fica de fora). */
export function blocosParaMarkdown(blocos: unknown, nivel = 0): string {
  if (!Array.isArray(blocos)) return ''
  const recuo = '  '.repeat(nivel)
  const saida: string[] = []
  const LISTA = ['bulletListItem', 'numberedListItem', 'checkListItem']
  // Itens de lista seguidos ficam em linhas seguidas; os outros blocos, separados por uma linha em branco.
  const juntar = () => saida.map((t, k) => (k === 0 ? '' : LISTA.includes(tiposSaida[k]) && tiposSaida[k] === tiposSaida[k - 1] ? '\n' : '\n\n') + t).join('')
  const tiposSaida: string[] = []
  let numero = 0
  for (const b of blocos as Bloco[]) {
    tiposSaida[saida.length] = b.type
    const p = b.props ?? {}, filhos = b.children ?? []
    numero = b.type === 'numberedListItem' ? numero + 1 : 0
    const comFilhos = (linha: string) => saida.push(recuo + linha + (filhos.length ? '\n' + blocosParaMarkdown(filhos, nivel + 1) : ''))
    switch (b.type) {
      case 'heading': comFilhos(`${'#'.repeat(Math.min(6, Number(p.level) || 1))} ${inlineParaMd(b.content)}`); break
      case 'bulletListItem': comFilhos(`- ${inlineParaMd(b.content)}`); break
      case 'numberedListItem': comFilhos(`${numero}. ${inlineParaMd(b.content)}`); break
      case 'checkListItem': comFilhos(`- [${p.checked ? 'x' : ' '}] ${inlineParaMd(b.content)}`); break
      case 'quote': comFilhos(inlineParaMd(b.content).split('\n').map(l => `> ${l}`).join('\n' + recuo)); break
      case 'codeBlock': {
        const texto = Array.isArray(b.content) ? (b.content as Inline[]).map(i => i.type === 'text' ? i.text : '').join('') : String(b.content ?? '')
        saida.push(recuo + '```' + (p.language && p.language !== 'text' ? String(p.language) : '') + '\n' + texto.split('\n').map(l => recuo + l).join('\n') + '\n' + recuo + '```')
        break
      }
      case 'divider': saida.push(recuo + '---'); break
      case 'table': {
        const linhas = ((b.content as { rows?: { cells: unknown[] }[] })?.rows ?? []).map(r => r.cells.map(celulaParaMd))
        if (!linhas.length) break
        const colunas = Math.max(...linhas.map(l => l.length))
        const linha = (cs: string[]) => '| ' + Array.from({ length: colunas }, (_, i) => cs[i] ?? '').join(' | ') + ' |'
        saida.push([linha(linhas[0]), '| ' + Array(colunas).fill('---').join(' | ') + ' |', ...linhas.slice(1).map(linha)].map(l => recuo + l).join('\n'))
        break
      }
      case 'image': saida.push(recuo + `![${escapar(String(p.caption || p.name || ''))}](${p.url ?? ''})`); break
      case 'video': case 'audio': saida.push(recuo + `<${b.type} url="${atributo(p.url)}"${p.name ? ` nome="${atributo(p.name)}"` : ''}/>`); break
      case 'file': saida.push(recuo + `<arquivo url="${atributo(p.url)}" nome="${atributo(p.name)}"/>`); break
      case 'toggleListItem':
        saida.push(recuo + `<details><summary>${inlineParaMd(b.content)}</summary>` + (filhos.length ? '\n' + blocosParaMarkdown(filhos, nivel + 1) : '') + '\n' + recuo + '</details>')
        break
      case 'destaque': comFilhos(`<aside icone="${atributo(p.icone || '💡')}" cor="${atributo(p.cor || 'cinza')}">${inlineParaMd(b.content).replace(/\n/g, '  ')}</aside>`); break
      case 'colunas':
        saida.push(recuo + '<colunas>\n' + filhos.map(c => recuo + '<coluna>\n' + blocosParaMarkdown(c.children ?? [], nivel) + '\n' + recuo + '</coluna>').join('\n') + '\n' + recuo + '</colunas>')
        break
      case 'base': saida.push(recuo + `<base id="${atributo(p.baseId)}"/>`); break
      case 'incorporar': saida.push(recuo + `<incorporar url="${atributo(p.url)}"/>`); break
      case 'botao': saida.push(recuo + `<botao rotulo="${atributo(p.rotulo)}"/>`); break
      default: comFilhos(inlineParaMd(b.content))
    }
  }
  return juntar()
}

// ---------------------------------------------------------------- Markdown → blocos

const desescapar = (s: string) => s.replace(/\\([\\`*_~[\]<>|#+\-.!])/g, '$1')
type Texto = { type: 'text'; text: string; styles: Estilos }

/** O texto de uma linha (negrito, itálico, código, links, menções) em conteúdo do editor. */
export function markdownParaInline(md: string): Inline[] {
  const saida: Inline[] = []
  const texto = (t: string, s: Estilos) => { if (!t) return; const u = saida[saida.length - 1]; if (u?.type === 'text' && JSON.stringify(u.styles) === JSON.stringify(s)) u.text += t; else saida.push({ type: 'text', text: t, styles: { ...s } }) }
  const percorrer = (s: string, estilos: Estilos, emLink = false): Texto[] | void => {
    const acumulado: Texto[] = []
    const pôr = (t: string, st: Estilos) => { if (emLink) { if (t) acumulado.push({ type: 'text', text: t, styles: { ...st } }) } else texto(t, st) }
    let i = 0, plano = ''
    const descarregar = () => { pôr(desescapar(plano), estilos); plano = '' }
    while (i < s.length) {
      const resto = s.slice(i)
      if (resto[0] === '\\' && resto.length > 1) { plano += resto.slice(0, 2); i += 2; continue }
      if (resto.startsWith('  \n') || resto[0] === '\n') { plano += '\n'; i += resto[0] === '\n' ? 1 : 3; continue }
      let m: RegExpExecArray | null
      if ((m = /^`([^`]+)`/.exec(resto))) { descarregar(); pôr(m[1], { ...estilos, code: true }); i += m[0].length; continue }
      if (!emLink && (m = /^@\[([^\]]*)\]\(([^)\s]+)\)/.exec(resto)) && PESSOA.test(m[2])) {
        descarregar(); saida.push({ type: 'pessoa', props: { userId: PESSOA.exec(m[2])![1], nome: desescapar(m[1]) } }); i += m[0].length; continue
      }
      if (!emLink && (m = /^\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(resto))) {
        descarregar()
        const mencao = MENCAO.exec(m[2])
        if (mencao) saida.push({ type: 'mencao', props: { paginaId: mencao[1].toLowerCase(), titulo: desescapar(m[1]), icone: '' } })
        else { const dentro = percorrer(m[1], estilos, true) as Texto[]; saida.push({ type: 'link', href: m[2], content: dentro.length ? dentro : [{ type: 'text', text: m[2], styles: {} }] }) }
        i += m[0].length; continue
      }
      // Sublinhado no meio de uma palavra (a_b_c) não marca itálico, como no Markdown comum.
      const noMeio = /[\p{L}\p{N}]/u.test(s[i - 1] ?? '')
      const marca = ([['**', 'bold'], ['__', 'bold'], ['~~', 'strike'], ['*', 'italic'], ['_', 'italic']] as const).find(([d]) => resto.startsWith(d) && resto.length > d.length && resto[d.length] !== ' ' && !(d[0] === '_' && noMeio))
      if (marca) {
        const [d, estilo] = marca
        const fim = acharFechamento(resto, d)
        if (fim > d.length) { descarregar(); const r = percorrer(resto.slice(d.length, fim), { ...estilos, [estilo]: true }, emLink); if (emLink && r) acumulado.push(...r); i += fim + d.length; continue }
      }
      if ((m = /^<u>([\s\S]*?)<\/u>/.exec(resto))) { descarregar(); const r = percorrer(m[1], { ...estilos, underline: true }, emLink); if (emLink && r) acumulado.push(...r); i += m[0].length; continue }
      plano += resto[0]; i++
    }
    descarregar()
    return acumulado
  }
  percorrer(md, {})
  return saida
}
function acharFechamento(s: string, d: string) {
  for (let j = d.length + 1; j <= s.length - d.length; j++) {
    if (s[j - 1] === '\\') continue
    if (s.startsWith(d, j) && s[j - 1] !== ' ' && !(d.length === 1 && s.startsWith(d + d, j))) return j
  }
  return -1
}

const recuoDe = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, '    ').length
const atributos = (s: string) => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&')]))
const SEPARADOR_TABELA = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const celulas = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(c => c.trim())

/** Markdown em blocos do editor (sem ids: o editor dá um a cada bloco). */
export function markdownParaBlocos(md: string): Bloco[] {
  return analisar(md.replace(/\r\n?/g, '\n').split('\n'))
}

function analisar(linhas: string[]): Bloco[] {
  const blocos: Bloco[] = []
  // Tira o recuo comum (o conteúdo de uma lista aninhada chega recuado).
  const minimo = Math.min(...linhas.filter(l => l.trim()).map(recuoDe), Infinity)
  const ls = minimo && Number.isFinite(minimo) ? linhas.map(l => l.trim() ? l.replace(/\t/g, '    ').slice(minimo) : '') : linhas
  let i = 0
  const filhosAte = (de: number) => {
    // As linhas seguintes mais recuadas que a atual são filhas do bloco.
    let j = de
    while (j < ls.length && (!ls[j].trim() ? (j + 1 < ls.length && recuoDe(ls[j + 1]) > 0) : recuoDe(ls[j]) > 0)) j++
    return j
  }
  while (i < ls.length) {
    const linha = ls[i]
    if (!linha.trim()) { i++; continue }
    if (recuoDe(linha) > 0) { const fim = filhosAte(i); const filhos = analisar(ls.slice(i, fim)); const u = blocos[blocos.length - 1]; if (u) u.children = [...(u.children ?? []), ...filhos]; else blocos.push(...filhos); i = fim; continue }
    const t = linha.trim()
    let m: RegExpExecArray | null
    const comFilhos = (b: Bloco) => { i++; const fim = filhosAte(i); if (fim > i) b.children = analisar(ls.slice(i, fim)); i = fim; blocos.push(b) }
    if ((m = /^(```+|~~~+)\s*([\w+#.-]*)\s*$/.exec(t))) {
      const cerca = m[1]; const corpo: string[] = []; i++
      while (i < ls.length && !ls[i].trim().startsWith(cerca)) corpo.push(ls[i++])
      i++
      blocos.push({ type: 'codeBlock', props: { language: m[2] || 'text' }, content: [{ type: 'text', text: corpo.join('\n'), styles: {} }] })
      continue
    }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(t))) { comFilhos({ type: 'heading', props: { level: Math.min(3, m[1].length) }, content: markdownParaInline(m[2].replace(/\s+#+\s*$/, '')) }); continue }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { blocos.push({ type: 'divider' }); i++; continue }
    if ((m = /^[-*+]\s+\[( |x|X)\]\s?(.*)$/.exec(t))) { comFilhos({ type: 'checkListItem', props: { checked: m[1] !== ' ' }, content: markdownParaInline(m[2]) }); continue }
    if ((m = /^[-*+]\s+(.*)$/.exec(t))) { comFilhos({ type: 'bulletListItem', content: markdownParaInline(m[1]) }); continue }
    if ((m = /^\d+[.)]\s+(.*)$/.exec(t))) { comFilhos({ type: 'numberedListItem', content: markdownParaInline(m[1]) }); continue }
    if (t.startsWith('>')) {
      const partes: string[] = []
      while (i < ls.length && ls[i].trim().startsWith('>')) partes.push(ls[i++].trim().replace(/^>\s?/, ''))
      blocos.push({ type: 'quote', content: markdownParaInline(partes.join('\n')) })
      continue
    }
    if (t.startsWith('|') && i + 1 < ls.length && SEPARADOR_TABELA.test(ls[i + 1].trim())) {
      const linhasTabela = [celulas(t)]; i += 2
      while (i < ls.length && ls[i].trim().startsWith('|')) linhasTabela.push(celulas(ls[i++]))
      const n = Math.max(...linhasTabela.map(l => l.length))
      blocos.push({ type: 'table', content: { type: 'tableContent', columnWidths: Array(n).fill(undefined), headerRows: 1,
        rows: linhasTabela.map(l => ({ cells: Array.from({ length: n }, (_, k) => ({ type: 'tableCell', props: {}, content: markdownParaInline(l[k] ?? '') })) })) } })
      continue
    }
    if ((m = /^!\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/.exec(t))) { blocos.push({ type: 'image', props: { url: m[2], caption: desescapar(m[1]) } }); i++; continue }
    if ((m = /^<aside([^>]*)>([\s\S]*?)<\/aside>$/.exec(t))) { const a = atributos(m[1]); comFilhos({ type: 'destaque', props: { icone: a.icone || '💡', cor: a.cor || 'cinza' }, content: markdownParaInline(m[2]) }); continue }
    if ((m = /^<details>\s*<summary>([\s\S]*?)<\/summary>(.*)$/.exec(t))) {
      const dentro: string[] = m[2].trim() && m[2].trim() !== '</details>' ? [m[2].replace(/<\/details>\s*$/, '')] : []
      const fechouNaLinha = /<\/details>\s*$/.test(t); i++
      if (!fechouNaLinha) { let fundo = 1; while (i < ls.length) { const l = ls[i].trim(); if (l.startsWith('<details>')) fundo++; if (l === '</details>' && !--fundo) { i++; break } dentro.push(ls[i++]) } }
      blocos.push({ type: 'toggleListItem', content: markdownParaInline(m[1]), children: analisar(dentro) })
      continue
    }
    if (t === '<colunas>') {
      const colunas: Bloco[] = []; i++
      let atual: string[] | null = null
      while (i < ls.length && ls[i].trim() !== '</colunas>') {
        const l = ls[i].trim()
        if (l === '<coluna>') atual = []
        else if (l === '</coluna>') { if (atual) colunas.push({ type: 'coluna', children: analisar(atual) }); atual = null }
        else if (atual) atual.push(ls[i])
        i++
      }
      i++
      if (colunas.length) blocos.push({ type: 'colunas', props: { larguras: '' }, children: colunas })
      continue
    }
    if ((m = /^<(base|incorporar|botao|arquivo|video|audio)\b([^>]*)\/?>(?:<\/\1>)?$/.exec(t))) {
      const a = atributos(m[2])
      blocos.push(m[1] === 'base' ? { type: 'base', props: { baseId: a.id ?? '' } } : m[1] === 'incorporar' ? { type: 'incorporar', props: { url: a.url ?? '' } }
        : m[1] === 'botao' ? { type: 'botao', props: { rotulo: a.rotulo || 'Novo botão' } } : { type: m[1] === 'arquivo' ? 'file' : m[1], props: { url: a.url ?? '', name: a.nome ?? '' } })
      i++; continue
    }
    // Parágrafo: as linhas seguidas que não começam outro bloco.
    const partes = [t]; i++
    while (i < ls.length && ls[i].trim() && recuoDe(ls[i]) === 0 && !comecaBloco(ls[i].trim(), ls[i + 1])) partes.push(ls[i++].trim())
    const fim = filhosAte(i)
    const b: Bloco = { type: 'paragraph', content: markdownParaInline(partes.join('\n')) }
    if (fim > i) { b.children = analisar(ls.slice(i, fim)); i = fim }
    blocos.push(b)
  }
  return blocos
}
function comecaBloco(t: string, seguinte?: string) {
  return /^(#{1,6}\s|```|~~~|[-*+]\s|\d+[.)]\s|>|<aside|<details>|<colunas>|<(base|incorporar|botao|arquivo|video|audio)\b|!\[|(-{3,}|\*{3,}|_{3,})$)/.test(t)
    || (t.startsWith('|') && seguinte !== undefined && SEPARADOR_TABELA.test(seguinte.trim()))
}
