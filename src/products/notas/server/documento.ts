// O documento colaborativo de uma página (Yjs), editado no servidor pela API e pelo conector, sem trocar o documento
// inteiro: blocos novos entram no mesmo documento que os editores abertos usam (como se fosse mais uma pessoa
// editando), então ninguém precisa recarregar e nada do que estava sendo escrito se perde. Quem está com a página
// aberta recebe o texto novo no próximo salvamento automático (o servidor devolve o estado fundido).
//
// O editor (BlockNote) roda aqui sem tela: só converte blocos ⇄ documento. Os blocos próprios das Notas entram com a
// mesma configuração da tela (tipo, propriedades, conteúdo), sem os componentes React.
import type * as YT from 'yjs'
import { deBase64, paraBase64 } from '../shared/colaboracao'
import { NotasError } from './db'
import type { Bloco } from '../shared/markdown'

const FRAGMENTO = 'conteudo'
// A mesma cópia do Yjs que o editor usa (com duas cópias, os nós de uma não entram no documento da outra).
type Conversor = { Y: typeof YT; editor: unknown; blocksToYXmlFragment: (e: never, b: never, f: YT.XmlFragment) => void; yXmlFragmentToBlocks: (e: never, f: YT.XmlFragment) => unknown[] }
let conversor: Promise<Conversor> | undefined

/** O editor sem tela, com o mesmo esquema da tela (carregado uma vez, na primeira edição). */
function carregar(): Promise<Conversor> {
  conversor ??= (async () => {
    const core = await import('@blocknote/core'), yjs = await import('@blocknote/core/yjs'), Y = await import('yjs')
    const nada = { render: () => ({ dom: undefined as unknown as HTMLElement }) }
    const bloco = (type: string, propSchema: Record<string, { default: string }>, content: 'inline' | 'none') => core.createBlockSpec({ type, propSchema, content } as never, nada as never)()
    const inline = (type: string, propSchema: Record<string, { default: string }>) => core.createInlineContentSpec({ type, propSchema, content: 'none' } as never, nada as never)
    const schema = core.BlockNoteSchema.create({
      blockSpecs: { ...core.defaultBlockSpecs,
        base: bloco('base', { baseId: { default: '' } }, 'none'),
        destaque: bloco('destaque', { icone: { default: '💡' }, cor: { default: 'cinza' } }, 'inline'),
        colunas: bloco('colunas', { larguras: { default: '' } }, 'none'),
        coluna: bloco('coluna', {}, 'none'),
        incorporar: bloco('incorporar', { url: { default: '' } }, 'none'),
        botao: bloco('botao', { rotulo: { default: 'Novo botão' }, acao: { default: 'blocos' }, texto: { default: '' }, baseId: { default: '' }, titulo: { default: '' } }, 'none'),
      } as never,
      inlineContentSpecs: { ...core.defaultInlineContentSpecs,
        mencao: inline('mencao', { paginaId: { default: '' }, titulo: { default: '' }, icone: { default: '' } }),
        pessoa: inline('pessoa', { userId: { default: '' }, nome: { default: '' } }),
      } as never,
    })
    return { Y: (Y as unknown as { default?: typeof YT }).default ?? Y as unknown as typeof YT, editor: core.BlockNoteEditor.create({ schema } as never), blocksToYXmlFragment: yjs.blocksToYXmlFragment as never, yXmlFragmentToBlocks: yjs.yXmlFragmentToBlocks as never }
  })()
  return conversor
}

/**
 * O documento da página: o estado salvo, ou (página que ainda não foi aberta no editor colaborativo) o conteúdo
 * semeado exatamente como a tela semeia (id de cliente 1 e o mesmo bloco inicial), para os dois se fundirem.
 */
async function abrir(estado: string | null, conteudo: unknown[]) {
  const c = await carregar(), Y = c.Y
  const doc = new Y.Doc()
  if (estado) Y.applyUpdate(doc, deBase64(estado))
  const fragmento = doc.getXmlFragment(FRAGMENTO)
  if (!fragmento.length) {
    const blocos = conteudo.length ? conteudo : [{ id: 'inicio', type: 'paragraph', props: {}, content: [], children: [] }]
    const semente = new Y.Doc()
    semente.clientID = 1
    c.blocksToYXmlFragment(c.editor as never, blocos as never, semente.getXmlFragment(FRAGMENTO))
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(semente))
  }
  return { c, doc, fragmento }
}

/** Os blocos novos já como nós do documento (para inserir num lugar dele). */
function nos(c: Conversor, blocos: Bloco[]) {
  const temporario = new c.Y.Doc()
  c.blocksToYXmlFragment(c.editor as never, blocos as never, temporario.getXmlFragment(FRAGMENTO))
  const grupo = temporario.getXmlFragment(FRAGMENTO).get(0) as YT.XmlElement | undefined
  return (grupo?.toArray() ?? []).map(n => (n as YT.XmlElement).clone())
}

/** Onde está o bloco com este id: o grupo (a lista de blocos irmãos) e a posição nele. */
function achar(grupo: YT.XmlElement, id: string): { grupo: YT.XmlElement; indice: number } | null {
  const filhos = grupo.toArray() as YT.XmlElement[]
  for (let i = 0; i < filhos.length; i++) {
    if (filhos[i].getAttribute('id') === id) return { grupo, indice: i }
    for (const neto of filhos[i].toArray() as YT.XmlElement[]) {
      if (neto.nodeName === 'blockGroup') { const r = achar(neto, id); if (r) return r }
    }
  }
  return null
}

export type Edicao =
  | { tipo: 'acrescentar'; blocos: Bloco[]; depoisDe?: string | null; noInicio?: boolean }
  | { tipo: 'substituir_blocos'; ids: string[]; blocos: Bloco[] }
  | { tipo: 'trocar_tudo'; blocos: Bloco[] }

/** Aplica a edição no documento e devolve o estado inteiro (para gravar), os blocos resultantes (conteúdo e busca) e só a mudança. */
export async function editarDocumento(estado: string | null, conteudo: unknown[], edicao: Edicao): Promise<{ estado: string; conteudo: unknown[]; atualizacao: string }> {
  const { c, doc, fragmento } = await abrir(estado, conteudo)
  const raiz = fragmento.get(0) as YT.XmlElement
  const antes = c.Y.encodeStateVector(doc)
  doc.transact(() => {
    if (edicao.tipo === 'trocar_tudo') {
      raiz.delete(0, raiz.length)
      raiz.insert(0, nos(c, edicao.blocos.length ? edicao.blocos : [{ type: 'paragraph' }]))
      return
    }
    if (edicao.tipo === 'acrescentar') {
      if (!edicao.blocos.length) return
      if (edicao.depoisDe) {
        const lugar = achar(raiz, edicao.depoisDe)
        if (!lugar) throw new NotasError(404, 'Bloco não encontrado nesta página (use um id de bloco da leitura em formato blocos).')
        lugar.grupo.insert(lugar.indice + 1, nos(c, edicao.blocos))
      } else if (edicao.noInicio) raiz.insert(0, nos(c, edicao.blocos))
      else {
        // Página "vazia" (só o parágrafo inicial em branco): o texto novo toma o lugar dele.
        const unico = raiz.length === 1 ? raiz.get(0) as YT.XmlElement : null
        const vazio = unico && unico.toArray().length === 1 && (unico.get(0) as YT.XmlElement).nodeName === 'paragraph' && !(unico.get(0) as YT.XmlElement).toString().replace(/<[^>]+>/g, '').trim()
        if (vazio) raiz.delete(0, 1)
        raiz.insert(raiz.length, nos(c, edicao.blocos))
      }
      return
    }
    // Substituir: os blocos pedidos (irmãos e seguidos) saem e os novos entram no lugar do primeiro.
    const lugares = edicao.ids.map(id => achar(raiz, id))
    if (!lugares.length || lugares.some(l => !l)) throw new NotasError(404, 'Bloco não encontrado nesta página.')
    const grupo = lugares[0]!.grupo, indices = lugares.map(l => l!.indice).sort((a, b) => a - b)
    if (lugares.some(l => l!.grupo !== grupo) || indices.some((v, k) => k && v !== indices[k - 1] + 1)) throw new NotasError(400, 'Os blocos a substituir precisam estar seguidos, no mesmo nível.')
    grupo.delete(indices[0], indices.length)
    if (edicao.blocos.length) grupo.insert(indices[0], nos(c, edicao.blocos))
    if (!raiz.length) raiz.insert(0, nos(c, [{ type: 'paragraph' }]))
  })
  // atualizacao: só a mudança (para transmitir a quem está com a página aberta).
  return { estado: paraBase64(c.Y.encodeStateAsUpdate(doc)), conteudo: c.yXmlFragmentToBlocks(c.editor as never, fragmento), atualizacao: paraBase64(c.Y.encodeStateAsUpdate(doc, antes)) }
}

/** Os blocos da página como estão no documento colaborativo (o mais atual; o conteúdo salvo pode estar atrás). */
export async function blocosDoDocumento(estado: string | null, conteudo: unknown[]) {
  if (!estado) return conteudo
  const { c, fragmento } = await abrir(estado, conteudo)
  return c.yXmlFragmentToBlocks(c.editor as never, fragmento)
}
