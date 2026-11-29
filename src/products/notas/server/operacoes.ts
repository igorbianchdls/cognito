// As operações das Notas, escritas uma vez: daqui saem a API v1 (/api/notas/v1, com chave ou login), a especificação
// OpenAPI, a página de documentação, o CLI e as ferramentas do conector do Claude/ChatGPT. Cada operação chama o
// código de sempre das Notas, como a pessoa: Particular, acesso restrito, convites e perfil valem igual.
// Conteúdo de página entra e sai em Markdown (shared/markdown.ts) e as gravações entram no documento colaborativo
// (server/documento.ts), sem derrubar quem está com a página aberta.
import { z } from 'zod'
import { aplicarSubstituicoes, LIMITE_HTML, parteDoHtml } from '../shared/artefatos'
import { montarArvore, textoDoConteudo, tituloExibido, type PaginaResumo } from '../shared/arvore'
import { novoId, TIPOS_PROPRIEDADE, TIPOS_VISAO, type Opcao, type Propriedade } from '../shared/bases'
import { blocosParaMarkdown, markdownParaBlocos } from '../shared/markdown'
import { conteudoDoModelo, MODELOS_PAGINA } from '../shared/modelos'
import { atualizarArtefato, criarArtefato, lerArtefato, listarArtefatos, versoesDoArtefato, type Artefato } from './artefatos'
import { alterarBase, criarBase, obterBase } from './bases'
import { alterarComentario, comentar, listarComentarios } from './comentarios'
import { alterarCompartilhamento, obterCompartilhamento } from './compartilhamento'
import { consultarBase, criarItensPorNome, editarItensPorNome, pessoasDaEmpresa } from './consultas'
import { comoPessoa, NotasError, type Contexto } from './db'
import { listarNotificacoes, marcarLidas } from './notificacoes'
import {
  arquivarPagina, arvore, atualizarPagina, buscar, criarPagina, duplicarPagina, editarConteudoDaPagina, enviarArquivo, exigirLeitura, favoritar,
  lerPaginaAtual, lixeira, moverPagina, proximaPosicao, apagarPagina, restaurarPagina,
} from './paginas'
import { listarVersoes, obterVersao, restaurarVersao } from './versoes'

export type EscopoNotas = 'leitura' | 'escrita'
type Exec<E> = { ctx: Contexto; e: E; origem: string }
export type OperacaoNotas = {
  id: string; ferramenta?: string; titulo: string; descricao: string; grupo: string
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; caminho: string; escopo: EscopoNotas
  entrada: () => z.AnyZodObject
  /** Gravações difíceis de desfazer: o conector mostra a prévia e pede confirmação (a API executa direto). */
  impacto?: (e: Record<string, unknown>) => string | null
  executar: (x: Exec<Record<string, unknown>>) => Promise<unknown>
}
function op<S extends z.AnyZodObject>(o: Omit<OperacaoNotas, 'entrada' | 'executar' | 'impacto'> & { entrada: () => S
  impacto?: (e: z.infer<S>) => string | null; executar: (x: Exec<z.infer<S>>) => Promise<unknown> }): OperacaoNotas {
  return o as unknown as OperacaoNotas
}

// ---------------------------------------------------------------- campos e respostas comuns

const id = (d = 'Id da página (do link /notas/<id> ou de uma busca).') => z.string().uuid().describe(d)
const markdown = (d = 'Conteúdo em Markdown: títulos, listas, tarefas "- [ ]", citação, código, tabelas, imagens, links, menções [Título](/notas/<id>) e @[Nome](otto://pessoa/<id>); os blocos das Notas: <aside icone="💡" cor="cinza">…</aside>, <details><summary>…</summary>…</details>, <colunas><coluna>…</coluna></colunas>.') =>
  z.string().max(500_000).describe(d)
const espaco = () => z.enum(['equipe', 'particular']).describe('equipe = toda a empresa vê; particular = só você.')
const PARTE = 100_000
const link = (origem: string, paginaId: string) => `${origem}/notas/${paginaId}`
const resumoPagina = (p: { id: string; titulo: string; icone: string | null; espaco?: string; parent_id?: string | null; tipo?: string; versao?: number; updated_at?: string }, origem: string) => ({
  id: p.id, titulo: tituloExibido(p.titulo), icone: p.icone ?? undefined, espaco: p.espaco, pagina_mae_id: p.parent_id ?? undefined, tipo: p.tipo,
  ...(p.versao !== undefined ? { versao: p.versao } : {}), ...(p.updated_at ? { editado_em: p.updated_at } : {}), link: link(origem, p.id),
})
const resumoArtefato = (a: Artefato, origem: string) => ({
  id: a.id, titulo: a.titulo, icone: a.icone ?? undefined, espaco: a.espaco, pagina_mae_id: a.parent_id ?? undefined, versao: a.versao,
  tamanho_kb: Math.ceil(new TextEncoder().encode(a.html).length / 1024), atualizado_em: a.atualizado_em, link: `${origem}/${a.parent_id ? 'notas' : 'artefatos'}/${a.id}`,
})
const conteudoNovo = (md?: string, modelo?: string) => {
  if (modelo) { const m = MODELOS_PAGINA.find(x => x.id === modelo); if (!m) throw new NotasError(400, `Modelo inexistente. Modelos: ${MODELOS_PAGINA.map(x => x.id).join(', ')}.`); return { blocos: conteudoDoModelo(m) as never[], titulo: m.titulo, icone: m.icone } }
  return { blocos: md ? markdownParaBlocos(md) : [] }
}
/** O texto simples de um bloco (para achar o trecho que se quer substituir). */
const textoDoBloco = (b: unknown) => textoDoConteudo([{ ...(b as object), children: [] }]).trim()

// ---------------------------------------------------------------- as operações

export const OPERACOES_NOTAS: OperacaoNotas[] = [
  // ----- navegar
  op({ id: 'arvore', ferramenta: 'notas_arvore', grupo: 'Navegar', titulo: 'Estrutura das Notas', metodo: 'GET', caminho: '/arvore', escopo: 'leitura',
    descricao: 'Todas as páginas e bases que você vê, em árvore (Equipe e Particular), com id e tipo. Use para achar onde criar ou o id de uma página pelo caminho.',
    entrada: () => z.object({ espaco: espaco().optional() }).strict(),
    executar: async ({ ctx, e, origem }) => {
      const a = await arvore(ctx)
      const no = (n: ReturnType<typeof montarArvore>[number]): unknown => ({ id: n.id, titulo: tituloExibido(n.titulo), icone: n.icone ?? undefined, tipo: n.tipo, link: link(origem, n.id), ...(n.filhos.length ? { filhos: n.filhos.map(no) } : {}) })
      return Object.fromEntries((e.espaco ? [e.espaco] : ['equipe', 'particular'] as const).map(esp => [esp, montarArvore(a.paginas as PaginaResumo[], esp).map(no)]))
    } }),
  op({ id: 'busca', ferramenta: 'notas_buscar', grupo: 'Navegar', titulo: 'Buscar nas Notas', metodo: 'GET', caminho: '/busca', escopo: 'leitura',
    descricao: 'Busca por palavras no título e no texto das páginas e itens (em português, com trechos destacados entre « »). Até 20 resultados, os mais relevantes primeiro.',
    entrada: () => z.object({ q: z.string().trim().min(1).max(200).describe('O que procurar.') }).strict(),
    executar: async ({ ctx, e, origem }) => ({ resultados: (await buscar(ctx, e.q) as { id: string; titulo: string; icone: string | null; espaco: string; parent_id: string | null; trecho: string | null; updated_at: string }[])
      .map(r => ({ ...resumoPagina(r, origem), trecho: r.trecho ?? undefined })) }) }),
  op({ id: 'recentes', ferramenta: 'notas_recentes_favoritos', grupo: 'Navegar', titulo: 'Recentes e favoritos', metodo: 'GET', caminho: '/recentes', escopo: 'leitura',
    descricao: 'As páginas que você abriu por último e as suas favoritas.', entrada: () => z.object({}).strict(),
    executar: async ({ ctx, origem }) => {
      const a = await arvore(ctx), por = new Map((a.paginas as PaginaResumo[]).map(p => [p.id, p]))
      const lista = (ids: string[]) => ids.map(i => por.get(i)).filter(Boolean).map(p => resumoPagina(p!, origem))
      return { recentes: lista(a.recentes), favoritos: lista(a.favoritos) }
    } }),
  op({ id: 'favorito', grupo: 'Navegar', titulo: 'Favoritar ou desfavoritar', metodo: 'PUT', caminho: '/paginas/{id}/favorito', escopo: 'escrita',
    descricao: 'Põe ou tira a página dos seus favoritos.', entrada: () => z.object({ id: id(), favorita: z.boolean().describe('true favorita, false tira.') }).strict(),
    executar: async ({ ctx, e }) => { await favoritar(ctx, e.id, e.favorita); return { ok: true } } }),
  op({ id: 'modelos', grupo: 'Navegar', titulo: 'Modelos de página', metodo: 'GET', caminho: '/modelos', escopo: 'leitura',
    descricao: 'Os modelos prontos para criar páginas (use o id em criar página).', entrada: () => z.object({}).strict(),
    executar: async () => ({ modelos: MODELOS_PAGINA.map(m => ({ id: m.id, nome: m.nome, descricao: m.descricao, icone: m.icone })) }) }),
  op({ id: 'lixeira.listar', grupo: 'Navegar', titulo: 'Lixeira', metodo: 'GET', caminho: '/lixeira', escopo: 'leitura',
    descricao: 'As páginas na lixeira (restauráveis por 30 dias).', entrada: () => z.object({}).strict(), executar: async ({ ctx }) => ({ paginas: await lixeira(ctx) }) }),
  op({ id: 'pessoas', ferramenta: 'notas_pessoas', grupo: 'Navegar', titulo: 'Pessoas da empresa', metodo: 'GET', caminho: '/pessoas', escopo: 'leitura',
    descricao: 'As pessoas da empresa, com o id para mencionar (@[Nome](otto://pessoa/<id>)), convidar numa página ou preencher propriedades de pessoa.',
    entrada: () => z.object({}).strict(), executar: async ({ ctx }) => pessoasDaEmpresa(ctx) }),
  op({ id: 'notificacoes', ferramenta: 'notas_notificacoes', grupo: 'Navegar', titulo: 'Notificações', metodo: 'GET', caminho: '/notificacoes', escopo: 'leitura',
    descricao: 'Suas menções, comentários, atribuições e lembretes (as 50 mais recentes) e quantas estão sem ler.', entrada: () => z.object({}).strict(),
    executar: async ({ ctx }) => listarNotificacoes(ctx) }),
  op({ id: 'notificacoes.lidas', grupo: 'Navegar', titulo: 'Marcar notificações como lidas', metodo: 'POST', caminho: '/notificacoes/lidas', escopo: 'escrita',
    descricao: 'Marca notificações como lidas (as informadas ou todas).', entrada: () => z.object({ ids: z.array(z.string().uuid().describe('Notificação.')).max(200).optional().describe('Quais (vazio = todas).') }).strict(),
    executar: async ({ ctx, e }) => { await marcarLidas(ctx, e.ids?.length ? e.ids : 'todas'); return { ok: true } } }),

  // ----- páginas
  op({ id: 'paginas.ler', ferramenta: 'notas_ler_pagina', grupo: 'Páginas', titulo: 'Ler página', metodo: 'GET', caminho: '/paginas/{id}', escopo: 'leitura',
    descricao: 'Uma página (ou item de base) com o conteúdo em Markdown, as propriedades (itens de base), as subpáginas e a versão. Conteúdo grande vem em partes: repita com inicio = proximo_inicio. Com formato blocos, traz os blocos do editor com os ids (para acrescentar depois de um bloco).',
    entrada: () => z.object({ id: id(), formato: z.enum(['markdown', 'blocos']).default('markdown').describe('markdown (padrão) ou blocos (o formato do editor, sem perda, com os ids).'),
      inicio: z.number().int().min(0).default(0).describe('Markdown: de onde ler (em caracteres).') }).strict(),
    executar: async ({ ctx, e, origem }) => {
      const p = await lerPaginaAtual(ctx, e.id)
      const filhas = (await arvore(ctx)).paginas.filter(x => x.parent_id === p.id && !x.base_id).map(x => resumoPagina(x, origem))
      let propriedades: Record<string, unknown> | undefined
      if (p.base_id) {
        const r = await consultarBase(ctx, p.base_id, { filtros: [], limite: 100 }).catch(() => null)
        const it = r?.itens.find(i => i.id === p.id) ?? (await consultarBase(ctx, p.base_id, { busca: p.titulo, limite: 100 })).itens.find(i => i.id === p.id)
        propriedades = it?.propriedades
      }
      const base = { ...resumoPagina(p, origem), pode_editar: p.pode_editar, bloqueada: p.bloqueada, editado_em: p.updated_at, base_id: p.base_id ?? undefined, subpaginas: filhas, ...(propriedades ? { propriedades } : {}) }
      if (p.tipo === 'base') return { ...base, aviso: 'É uma base de dados: use notas_consultar_base (ou POST /bases/{id}/consulta) para os itens.' }
      if (e.formato === 'blocos') return { ...base, blocos: p.conteudo }
      const md = blocosParaMarkdown(p.conteudo), parte = parteDoHtml(md, e.inicio, PARTE)
      return { ...base, markdown: parte.trecho, total_caracteres: parte.total, proximo_inicio: parte.proximo_inicio }
    } }),
  op({ id: 'paginas.criar', ferramenta: 'notas_criar_pagina', grupo: 'Páginas', titulo: 'Criar página', metodo: 'POST', caminho: '/paginas', escopo: 'escrita',
    descricao: `Cria uma página (com o conteúdo em Markdown, ou de um modelo) num espaço ou dentro de outra página. Dentro de uma base, vira um item dela (para itens com propriedades, use criar itens). Modelos: ${MODELOS_PAGINA.map(m => `${m.id} (${m.nome})`).join(', ')}.`,
    entrada: () => z.object({ titulo: z.string().trim().max(500).optional().describe('Título.'), icone: z.string().trim().max(16).optional().describe('Um emoji.'), conteudo: markdown().optional(),
      pagina_mae_id: id('Página onde a nova fica dentro (herda o espaço e o acesso).').optional(), espaco: espaco().default('equipe'),
      modelo: z.string().max(40).optional().describe('Id de um modelo (ver Modelos de página); ignora conteudo.') }).strict(),
    executar: async ({ ctx, e, origem }) => {
      const c = conteudoNovo(e.conteudo, e.modelo)
      const p = await criarPagina(ctx, { parent_id: e.pagina_mae_id, espaco: e.espaco, titulo: e.titulo ?? c.titulo ?? '', icone: e.icone ?? c.icone ?? null })
      const final = c.blocos.length ? await editarConteudoDaPagina(ctx, p.id, { tipo: 'acrescentar', blocos: c.blocos }) : p
      return { pagina: resumoPagina(final, origem) }
    } }),
  op({ id: 'paginas.alterar', ferramenta: 'notas_editar_pagina', grupo: 'Páginas', titulo: 'Editar título, ícone e opções da página', metodo: 'PATCH', caminho: '/paginas/{id}', escopo: 'escrita',
    descricao: 'Muda título, ícone, capa, bloqueio, largura total, texto pequeno ou fonte. O conteúdo muda com acrescentar e substituir. Com versao, recusa se alguém salvou antes (409).',
    entrada: () => z.object({ id: id(), titulo: z.string().max(500).optional().describe('Novo título.'), icone: z.string().max(16).nullable().optional().describe('Novo emoji (null tira).'),
      capa: z.string().max(2000).nullable().optional().describe('Endereço da imagem de capa (null tira).'), bloqueada: z.boolean().optional().describe('Bloquear contra edição.'),
      largura_total: z.boolean().optional().describe('Página na largura toda.'), texto_pequeno: z.boolean().optional().describe('Letra menor.'),
      fonte: z.enum(['padrao', 'serifa', 'mono']).optional().describe('Fonte.'), versao: z.number().int().positive().optional().describe('A versão que você leu.') }).strict(),
    executar: async ({ ctx, e, origem }) => { const { id: pid, versao, ...mudanca } = e; return { pagina: resumoPagina(await atualizarPagina(ctx, pid, versao ?? null, mudanca as never), origem) } } }),
  op({ id: 'paginas.acrescentar', ferramenta: 'notas_acrescentar', grupo: 'Páginas', titulo: 'Acrescentar conteúdo', metodo: 'POST', caminho: '/paginas/{id}/acrescentar', escopo: 'escrita',
    descricao: 'Acrescenta conteúdo em Markdown no fim (padrão), no início ou depois de um bloco, sem mexer no resto. Quem está com a página aberta vê o texto chegar sem recarregar. Página vazia: o texto vira o conteúdo.',
    entrada: () => z.object({ id: id(), conteudo: markdown(), onde: z.enum(['fim', 'inicio']).default('fim').describe('fim ou inicio (ignorado com depois_do_bloco).'),
      depois_do_bloco: z.string().max(100).optional().describe('Id de um bloco (leitura com formato blocos): o conteúdo entra logo depois dele.') }).strict(),
    executar: async ({ ctx, e, origem }) => ({ pagina: resumoPagina(await editarConteudoDaPagina(ctx, e.id, { tipo: 'acrescentar', blocos: markdownParaBlocos(e.conteudo), depoisDe: e.depois_do_bloco, noInicio: e.onde === 'inicio' }), origem) }) }),
  op({ id: 'paginas.substituir', ferramenta: 'notas_substituir_trecho', grupo: 'Páginas', titulo: 'Substituir um trecho', metodo: 'POST', caminho: '/paginas/{id}/substituir', escopo: 'escrita',
    descricao: 'Troca um trecho da página por conteúdo novo em Markdown: os blocos do que contém trecho (único na página) até o que contém ate_trecho (opcional), ou os blocos informados por id. Conteúdo vazio apaga. O resto da página não muda.',
    entrada: () => z.object({ id: id(), trecho: z.string().min(1).max(500).optional().describe('Texto do primeiro bloco a trocar (precisa aparecer em um bloco só).'),
      ate_trecho: z.string().min(1).max(500).optional().describe('Texto do último bloco a trocar (opcional: só o primeiro).'),
      blocos: z.array(z.string().max(100).describe('Id de bloco.')).max(200).optional().describe('Em vez de trecho: os ids dos blocos (seguidos).'),
      conteudo: markdown('O que entra no lugar, em Markdown (vazio apaga os blocos).') }).strict(),
    executar: async ({ ctx, e, origem }) => {
      let ids = e.blocos
      if (!ids?.length) {
        if (!e.trecho) throw new NotasError(400, 'Informe trecho (texto do bloco) ou blocos (ids).')
        const blocos = ((await lerPaginaAtual(ctx, e.id)).conteudo as { id: string }[]) ?? []
        const achar = (t: string) => { const k = blocos.map((b, i) => textoDoBloco(b).includes(t) ? i : -1).filter(i => i >= 0); if (!k.length) throw new NotasError(404, `“${t}” não aparece na página (em blocos do primeiro nível).`); if (k.length > 1) throw new NotasError(409, `“${t}” aparece em ${k.length} blocos: use um trecho maior.`); return k[0] }
        const de = achar(e.trecho), ate = e.ate_trecho ? achar(e.ate_trecho) : de
        if (ate < de) throw new NotasError(400, 'ate_trecho vem antes de trecho na página.')
        ids = blocos.slice(de, ate + 1).map(b => b.id)
      }
      return { pagina: resumoPagina(await editarConteudoDaPagina(ctx, e.id, { tipo: 'substituir_blocos', ids, blocos: markdownParaBlocos(e.conteudo) }), origem) }
    } }),
  op({ id: 'paginas.conteudo', grupo: 'Páginas', titulo: 'Trocar o conteúdo inteiro', metodo: 'PUT', caminho: '/paginas/{id}/conteudo', escopo: 'escrita',
    descricao: 'Substitui todo o conteúdo da página (o antes fica no histórico). Para mudanças pontuais, prefira acrescentar ou substituir.',
    entrada: () => z.object({ id: id(), conteudo: markdown().optional(), blocos: z.array(z.record(z.unknown())).max(5000).optional().describe('Em vez de Markdown: os blocos do editor.') }).strict(),
    executar: async ({ ctx, e, origem }) => ({ pagina: resumoPagina(await editarConteudoDaPagina(ctx, e.id, { tipo: 'trocar_tudo', blocos: (e.blocos as never[] | undefined) ?? markdownParaBlocos(e.conteudo ?? '') }), origem) }) }),
  op({ id: 'paginas.mover', ferramenta: 'notas_mover', grupo: 'Páginas', titulo: 'Mover página', metodo: 'POST', caminho: '/paginas/{id}/mover', escopo: 'escrita',
    descricao: 'Move a página (com as subpáginas) para dentro de outra página, ou para o primeiro nível de um espaço. Vai para o fim da lista do destino.',
    entrada: () => z.object({ id: id(), pagina_mae_id: id('Nova página-mãe (vazio = primeiro nível).').nullable().optional(), espaco: espaco().optional() }).strict(),
    executar: async ({ ctx, e, origem }) => {
      const destino = await comoPessoa(ctx, async c => {
        await exigirLeitura(c, ctx)
        const mae = e.pagina_mae_id ? (await c.query('SELECT espaco FROM notas.paginas WHERE id = $1', [e.pagina_mae_id])).rows[0] as { espaco: 'equipe' | 'particular' } | undefined : undefined
        if (e.pagina_mae_id && !mae) throw new NotasError(404, 'Página-mãe não encontrada.')
        const esp = mae?.espaco ?? e.espaco ?? 'equipe'
        return { parent_id: e.pagina_mae_id ?? null, espaco: esp, posicao: await proximaPosicao(c, ctx, e.pagina_mae_id ?? null, esp) }
      })
      return { pagina: resumoPagina(await moverPagina(ctx, e.id, destino) as never, origem) }
    } }),
  op({ id: 'paginas.duplicar', ferramenta: 'notas_duplicar', grupo: 'Páginas', titulo: 'Duplicar página', metodo: 'POST', caminho: '/paginas/{id}/duplicar', escopo: 'escrita',
    descricao: 'Cria uma cópia da página (com o conteúdo) logo abaixo dela.', entrada: () => z.object({ id: id() }).strict(),
    executar: async ({ ctx, e, origem }) => ({ pagina: resumoPagina(await duplicarPagina(ctx, e.id) as never, origem) }) }),
  op({ id: 'paginas.lixeira', ferramenta: 'notas_lixeira', grupo: 'Páginas', titulo: 'Lixeira: enviar, restaurar ou apagar de vez', metodo: 'POST', caminho: '/paginas/{id}/lixeira', escopo: 'escrita',
    descricao: 'Manda a página (e as subpáginas) para a lixeira, restaura da lixeira, ou apaga de vez (só da lixeira; não dá para desfazer).',
    entrada: () => z.object({ id: id(), acao: z.enum(['enviar', 'restaurar', 'apagar_de_vez']).describe('O que fazer.') }).strict(),
    impacto: e => e.acao === 'enviar' ? 'Mandar a página e as subpáginas para a lixeira?' : e.acao === 'apagar_de_vez' ? 'Apagar a página de vez? Não dá para desfazer.' : null,
    executar: async ({ ctx, e }) => { if (e.acao === 'enviar') await arquivarPagina(ctx, e.id); else if (e.acao === 'restaurar') await restaurarPagina(ctx, e.id); else await apagarPagina(ctx, e.id); return { ok: true, acao: e.acao } } }),
  op({ id: 'arquivos.enviar', grupo: 'Páginas', titulo: 'Enviar imagem ou arquivo', metodo: 'POST', caminho: '/arquivos', escopo: 'escrita',
    descricao: 'Guarda uma imagem ou arquivo (em base64, até 10 MB por aqui) e devolve o endereço para usar no Markdown: ![legenda](endereço) ou <arquivo url="…" nome="…"/>.',
    entrada: () => z.object({ nome: z.string().trim().min(1).max(200).describe('Nome do arquivo, com extensão.'), tipo: z.string().max(120).describe('Tipo MIME, ex.: image/png.'),
      base64: z.string().min(1).max(14_000_000).describe('O conteúdo em base64.') }).strict(),
    executar: async ({ ctx, e }) => { const b = Buffer.from(e.base64, 'base64'); if (b.length > 10 * 1024 * 1024) throw new NotasError(413, 'Até 10 MB por aqui.'); return enviarArquivo(ctx, { nome: e.nome, tipo: e.tipo, conteudo: b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer }) } }),

  // ----- bases de dados
  op({ id: 'bases.consultar', ferramenta: 'notas_consultar_base', grupo: 'Bases', titulo: 'Consultar base de dados', metodo: 'POST', caminho: '/bases/{id}/consulta', escopo: 'leitura',
    descricao: 'Os itens de uma base com filtros, ordenação, busca e (opcional) uma visão salva, usando os nomes das propriedades e das opções. Traz também as propriedades e visões da base, o total e, com agrupar_por, a contagem por grupo. Em páginas de até 100: repita com cursor = proximo_cursor.',
    entrada: () => z.object({ id: id('Id da base.'), visao: z.string().max(120).optional().describe('Nome ou id de uma visão salva (os filtros e a ordem dela valem).'),
      filtros: z.array(z.object({ propriedade: z.string().max(120).describe('Nome da propriedade (ou "Título").'),
        operador: z.enum(['contem', 'nao_contem', 'igual', 'diferente', 'comeca', 'termina', 'vazio', 'nao_vazio', 'maior', 'menor', 'maior_igual', 'menor_igual', 'antes', 'depois', 'marcado', 'desmarcado', 'tem', 'nao_tem']).optional().describe('Como comparar (padrão: o primeiro que o tipo aceita).'),
        valor: z.union([z.string().max(500), z.number(), z.boolean()]).optional().describe('Valor (nome da opção, texto, número, data AAAA-MM-DD).') }).strict()).max(20).default([]).describe('Filtros.'),
      juncao: z.enum(['e', 'ou']).default('e').describe('Todos os filtros (e) ou qualquer um (ou).'),
      ordenacao: z.array(z.object({ propriedade: z.string().max(120).describe('Nome da propriedade.'), direcao: z.enum(['asc', 'desc']).default('asc').describe('Crescente ou decrescente.') }).strict()).max(5).default([]).describe('Ordem.'),
      busca: z.string().max(200).optional().describe('Texto em qualquer campo.'), agrupar_por: z.string().max(120).optional().describe('Contar por esta propriedade (seleção, status, pessoa).'),
      limite: z.number().int().min(1).max(100).default(50).describe('Itens por página.'), cursor: z.number().int().min(0).default(0).describe('De onde continuar (proximo_cursor).') }).strict(),
    executar: async ({ ctx, e }) => { const { id: bid, ...q } = e; return consultarBase(ctx, bid, q) } }),
  op({ id: 'bases.criar', ferramenta: 'notas_criar_base', grupo: 'Bases', titulo: 'Criar base de dados', metodo: 'POST', caminho: '/bases', escopo: 'escrita',
    descricao: 'Cria uma base de dados (vazia, ou o modelo tarefas com Status, Responsável, Prazo e Prioridade), com as propriedades que você quiser, num espaço ou dentro de uma página.',
    entrada: () => z.object({ titulo: z.string().trim().min(1).max(500).describe('Nome da base.'), pagina_mae_id: id('Página onde a base fica (opcional).').optional(), espaco: espaco().default('equipe'),
      modelo: z.enum(['vazia', 'tarefas']).default('vazia').describe('vazia ou tarefas.'), visao: z.enum(TIPOS_VISAO as [string, ...string[]]).default('tabela').describe('Visão inicial.'),
      propriedades: z.array(z.object({ nome: z.string().trim().min(1).max(100).describe('Nome.'), tipo: z.enum(TIPOS_PROPRIEDADE as unknown as [string, ...string[]]).describe('Tipo.'),
        opcoes: z.array(z.string().trim().min(1).max(100).describe('Opção.')).max(100).optional().describe('Seleção, multisseleção e status: as opções.') }).strict()).max(50).default([]).describe('Propriedades além das do modelo.') }).strict(),
    executar: async ({ ctx, e, origem }) => {
      const b = (await criarBase(ctx, { parent_id: e.pagina_mae_id, espaco: e.espaco, titulo: e.titulo, modelo: e.modelo, visao: e.visao as never })).base
      if (e.propriedades.length) {
        const { base } = await obterBase(ctx, b.id, true)
        await alterarBase(ctx, b.id, { esquema: [...(base.esquema as Propriedade[]), ...e.propriedades.map(p => novaPropriedade(p.nome, p.tipo, p.opcoes))] })
      }
      return { base: { id: b.id, titulo: e.titulo, link: link(origem, b.id) } }
    } }),
  op({ id: 'bases.alterar', ferramenta: 'notas_alterar_base', grupo: 'Bases', titulo: 'Alterar propriedades da base', metodo: 'PATCH', caminho: '/bases/{id}', escopo: 'escrita',
    descricao: 'Acrescenta propriedades, renomeia, acrescenta opções ou remove propriedades (remover apaga os valores delas em todos os itens).',
    entrada: () => z.object({ id: id('Id da base.'),
      adicionar: z.array(z.object({ nome: z.string().trim().min(1).max(100).describe('Nome.'), tipo: z.enum(TIPOS_PROPRIEDADE as unknown as [string, ...string[]]).describe('Tipo.'), opcoes: z.array(z.string().trim().min(1).max(100).describe('Opção.')).max(100).optional().describe('Opções.') }).strict()).max(50).default([]).describe('Propriedades novas.'),
      renomear: z.array(z.object({ de: z.string().max(100).describe('Nome atual.'), para: z.string().trim().min(1).max(100).describe('Nome novo.') }).strict()).max(50).default([]).describe('Renomear.'),
      opcoes: z.array(z.object({ propriedade: z.string().max(100).describe('Propriedade.'), adicionar: z.array(z.string().trim().min(1).max(100).describe('Opção.')).max(100).describe('Opções novas.') }).strict()).max(50).default([]).describe('Opções novas em seleções e status.'),
      remover: z.array(z.string().max(100).describe('Nome.')).max(50).default([]).describe('Propriedades a remover.') }).strict(),
    impacto: e => e.remover.length ? `Remover ${e.remover.join(', ')}? Os valores dessas propriedades somem de todos os itens.` : null,
    executar: async ({ ctx, e }) => {
      const { base } = await obterBase(ctx, e.id, true)
      let esquema = structuredClone(base.esquema as Propriedade[])
      const acha = (nome: string) => { const p = esquema.find(x => x.nome.toLowerCase() === nome.toLowerCase() || x.id === nome); if (!p) throw new NotasError(400, `A base não tem a propriedade “${nome}”.`); return p }
      for (const r of e.renomear) acha(r.de).nome = r.para
      for (const o of e.opcoes) { const p = acha(o.propriedade); p.opcoes = [...(p.opcoes ?? []), ...o.adicionar.filter(n => !p.opcoes?.some(x => x.nome.toLowerCase() === n.toLowerCase())).map(n => novaOpcao(n, p.tipo))] }
      const remover = new Set(e.remover.map(n => acha(n).id))
      esquema = [...esquema.filter(p => !remover.has(p.id)), ...e.adicionar.map(p => novaPropriedade(p.nome, p.tipo, p.opcoes))]
      await alterarBase(ctx, e.id, { esquema })
      return { propriedades: esquema.map(p => ({ nome: p.nome, tipo: p.tipo, ...(p.opcoes?.length ? { opcoes: p.opcoes.map(o => o.nome) } : {}) })) }
    } }),
  op({ id: 'itens.criar', ferramenta: 'notas_criar_itens', grupo: 'Bases', titulo: 'Criar itens na base', metodo: 'POST', caminho: '/bases/{id}/itens', escopo: 'escrita',
    descricao: 'Cria até 100 itens numa base, com valores pelos nomes das propriedades e das opções (ex.: { "Status": "Em andamento", "Prazo": "2026-12-01", "Responsável": ["<id da pessoa>"] }) e, se quiser, conteúdo em Markdown.',
    entrada: () => z.object({ id: id('Id da base.'), itens: z.array(z.object({ titulo: z.string().max(500).describe('Nome do item.'),
      propriedades: z.record(z.unknown()).default({}).describe('Valores por nome da propriedade.'), conteudo: markdown('Conteúdo da página do item (opcional).').optional() }).strict()).min(1).max(100).describe('Os itens.') }).strict(),
    executar: async ({ ctx, e }) => {
      const r = await criarItensPorNome(ctx, e.id, e.itens.map(i => ({ titulo: i.titulo, propriedades: i.propriedades })))
      for (const [k, i] of e.itens.entries()) if (i.conteudo) await editarConteudoDaPagina(ctx, r.criados[k].id, { tipo: 'acrescentar', blocos: markdownParaBlocos(i.conteudo) })
      return r
    } }),
  op({ id: 'itens.editar', ferramenta: 'notas_editar_itens', grupo: 'Bases', titulo: 'Editar itens', metodo: 'PATCH', caminho: '/itens', escopo: 'escrita',
    descricao: 'Muda título e propriedades de até 200 itens (de uma ou mais bases), pelos nomes das propriedades e das opções. Só os campos enviados mudam; vazio ou null limpa.',
    entrada: () => z.object({ itens: z.array(z.object({ id: id('Id do item.'), titulo: z.string().max(500).optional().describe('Novo nome.'),
      propriedades: z.record(z.unknown()).default({}).describe('Valores por nome da propriedade.') }).strict()).min(1).max(200).describe('As mudanças.') }).strict(),
    impacto: e => e.itens.length > 50 ? `Alterar ${e.itens.length} itens de uma vez?` : null,
    executar: async ({ ctx, e }) => editarItensPorNome(ctx, e.itens) }),

  // ----- colaboração
  op({ id: 'comentarios.listar', ferramenta: 'notas_comentarios', grupo: 'Colaboração', titulo: 'Comentários da página', metodo: 'GET', caminho: '/paginas/{id}/comentarios', escopo: 'leitura',
    descricao: 'As discussões da página (na página ou num trecho), com as respostas, quem escreveu e se estão resolvidas.', entrada: () => z.object({ id: id(), abertas: z.boolean().default(false).describe('Só as não resolvidas.') }).strict(),
    executar: async ({ ctx, e }) => {
      const todos = await listarComentarios(ctx, e.id)
      const discussoes = todos.filter(c => !c.discussao_id).filter(d => !e.abertas || !d.resolvido)
      return { discussoes: discussoes.map(d => ({ id: d.id, trecho: d.trecho ?? undefined, bloco_id: d.bloco_id ?? undefined, resolvida: d.resolvido, autor: d.autor, texto: d.texto, em: d.created_at,
        respostas: todos.filter(r => r.discussao_id === d.id).map(r => ({ id: r.id, autor: r.autor, texto: r.texto, em: r.created_at })) })) }
    } }),
  op({ id: 'comentarios.criar', ferramenta: 'notas_comentar', grupo: 'Colaboração', titulo: 'Comentar ou responder', metodo: 'POST', caminho: '/paginas/{id}/comentarios', escopo: 'escrita',
    descricao: 'Abre uma discussão na página (ou num bloco, citando um trecho) ou responde a uma discussão. Quem criou a página e quem participa recebem aviso.',
    entrada: () => z.object({ id: id(), texto: z.string().trim().min(1).max(5000).describe('O comentário.'), responder_a: z.string().uuid().optional().describe('Id da discussão a responder.'),
      bloco_id: z.string().max(100).optional().describe('Comentar num bloco (id da leitura em blocos).'), trecho: z.string().max(300).optional().describe('O trecho citado.') }).strict(),
    executar: async ({ ctx, e }) => ({ comentario: await comentar(ctx, e.id, { texto: e.texto, discussao_id: e.responder_a, bloco_id: e.bloco_id, trecho: e.trecho }) }) }),
  op({ id: 'comentarios.alterar', ferramenta: 'notas_resolver_comentario', grupo: 'Colaboração', titulo: 'Resolver, reabrir ou editar comentário', metodo: 'PATCH', caminho: '/comentarios/{id}', escopo: 'escrita',
    descricao: 'Resolve ou reabre uma discussão (quem escreveu ou quem edita a página) ou corrige o texto (só quem escreveu).',
    entrada: () => z.object({ id: z.string().uuid().describe('Id do comentário ou discussão.'), resolvido: z.boolean().optional().describe('true resolve, false reabre.'), texto: z.string().trim().min(1).max(5000).optional().describe('Texto corrigido.') }).strict(),
    executar: async ({ ctx, e }) => ({ comentario: await alterarComentario(ctx, e.id, { resolvido: e.resolvido, texto: e.texto }) }) }),
  op({ id: 'versoes.listar', ferramenta: 'notas_historico', grupo: 'Colaboração', titulo: 'Histórico de versões', metodo: 'GET', caminho: '/paginas/{id}/versoes', escopo: 'leitura',
    descricao: 'As versões guardadas da página (até 100, as mais novas primeiro); com versao_id, o conteúdo daquela versão em Markdown.',
    entrada: () => z.object({ id: id(), versao_id: z.string().uuid().optional().describe('Ver o conteúdo de uma versão.') }).strict(),
    executar: async ({ ctx, e }) => {
      if (e.versao_id) { const v = await obterVersao(ctx, e.id, e.versao_id) as { titulo: string; conteudo: unknown; versao: number; created_at: string; autor: string | null }; return { versao: { titulo: v.titulo, versao: v.versao, em: v.created_at, autor: v.autor, markdown: blocosParaMarkdown(v.conteudo) } } }
      return { versoes: await listarVersoes(ctx, e.id) }
    } }),
  op({ id: 'versoes.restaurar', ferramenta: 'notas_restaurar_versao', grupo: 'Colaboração', titulo: 'Restaurar versão', metodo: 'POST', caminho: '/paginas/{id}/versoes/{versao_id}/restaurar', escopo: 'escrita',
    descricao: 'Volta a página para uma versão do histórico (a atual também fica guardada, dá para voltar).', entrada: () => z.object({ id: id(), versao_id: z.string().uuid().describe('A versão.') }).strict(),
    impacto: () => 'Voltar a página para esta versão? O conteúdo atual fica guardado no histórico.',
    executar: async ({ ctx, e, origem }) => ({ pagina: resumoPagina(await restaurarVersao(ctx, e.id, e.versao_id) as never, origem) }) }),
  op({ id: 'compartilhar.ler', grupo: 'Colaboração', titulo: 'Compartilhamento da página', metodo: 'GET', caminho: '/paginas/{id}/compartilhamento', escopo: 'leitura',
    descricao: 'Quem vê a página: toda a empresa ou só convidados, os convidados com o nível e se há link público.', entrada: () => z.object({ id: id() }).strict(),
    executar: async ({ ctx, e, origem }) => { const c = await obterCompartilhamento(ctx, e.id); return { ...c, link_publico: c.token ? `${origem}/n/${c.token}` : null, token: undefined } } }),
  op({ id: 'compartilhar.alterar', ferramenta: 'notas_compartilhar', grupo: 'Colaboração', titulo: 'Compartilhar página', metodo: 'PUT', caminho: '/paginas/{id}/compartilhamento', escopo: 'escrita',
    descricao: 'Só quem criou a página: deixa para toda a empresa ou só para convidados (vale para as subpáginas), troca a lista de convidados (com ver ou editar) e liga ou desliga o link público (qualquer pessoa com o link lê).',
    entrada: () => z.object({ id: id(), acesso: z.enum(['empresa', 'restrito']).optional().describe('empresa ou restrito (só convidados).'),
      convidados: z.array(z.object({ pessoa_id: z.string().max(100).describe('Id da pessoa (de Pessoas da empresa).'), nivel: z.enum(['ver', 'editar']).describe('ver ou editar.') }).strict()).max(100).optional().describe('Lista completa de convidados (substitui).'),
      link_publico: z.boolean().optional().describe('true liga o link público; false desliga.') }).strict(),
    impacto: e => e.link_publico ? 'Ligar o link público? Qualquer pessoa com o link poderá ler a página.' : e.acesso === 'empresa' ? 'Abrir a página para toda a empresa?' : null,
    executar: async ({ ctx, e, origem }) => {
      await alterarCompartilhamento(ctx, e.id, { acesso: e.acesso, publica: e.link_publico, convidados: e.convidados?.map(c => ({ user_id: c.pessoa_id, nivel: c.nivel })) })
      const c = await obterCompartilhamento(ctx, e.id); return { ...c, link_publico: c.token ? `${origem}/n/${c.token}` : null, token: undefined }
    } }),

  // ----- artefatos (as mesmas ferramentas de antes)
  op({ id: 'artefatos.criar', ferramenta: 'notas_criar_artefato', grupo: 'Artefatos', titulo: 'Criar artefato', metodo: 'POST', caminho: '/artefatos', escopo: 'escrita',
    descricao: 'Cria um artefato: uma página em HTML interativo (painel, calculadora, relatório, apresentação, protótipo) que a equipe abre na aba Artefatos (ou dentro de uma página das Notas, com pagina_mae_id). Roda isolado e sem acesso à rede: os dados vão escritos no próprio HTML. Devolve o link.',
    entrada: () => z.object({ titulo: z.string().trim().min(1).max(500).optional().describe('Nome do artefato. Se omitido, usa o <title> do HTML.'), html: htmlArtefato(),
      icone: z.string().trim().max(16).optional().describe('Um emoji para o ícone, ex.: "📊".'), pagina_mae_id: id('Página das Notas onde o artefato fica dentro (opcional). Herda o espaço e o acesso dela.').optional(),
      espaco: espaco().default('equipe'), resumo: z.string().trim().max(300).optional().describe('O que é esta primeira versão, em uma frase.') }).strict(),
    executar: async ({ ctx, e, origem }) => ({ artefato: resumoArtefato(await criarArtefato(ctx, { titulo: e.titulo, html: e.html, icone: e.icone, parent_id: e.pagina_mae_id, espaco: e.espaco, resumo: e.resumo }), origem) }) }),
  op({ id: 'artefatos.ler', ferramenta: 'notas_ler_artefato', grupo: 'Artefatos', titulo: 'Ler artefato', metodo: 'GET', caminho: '/artefatos/{id}', escopo: 'leitura',
    descricao: 'O HTML atual de um artefato, para revisar ou editar em cima. HTML grande vem em partes: repita com inicio = proximo_inicio até ele vir nulo.',
    entrada: () => z.object({ id: id('ID do artefato (de listar artefatos ou do link).'), inicio: z.number().int().min(0).default(0).describe('Posição (em caracteres) de onde ler; 0 = do começo.') }).strict(),
    executar: async ({ ctx, e, origem }) => { const a = await lerArtefato(ctx, e.id), p = parteDoHtml(a.html, e.inicio, 150_000)
      return { artefato: resumoArtefato(a, origem), pode_editar: a.pode_editar, html: p.trecho, inicio: p.inicio, fim: p.fim, total_caracteres: p.total, proximo_inicio: p.proximo_inicio } } }),
  op({ id: 'artefatos.atualizar', ferramenta: 'notas_atualizar_artefato', grupo: 'Artefatos', titulo: 'Atualizar artefato', metodo: 'PATCH', caminho: '/artefatos/{id}', escopo: 'escrita',
    descricao: 'Grava uma nova versão de um artefato (as anteriores ficam guardadas). Envie o HTML inteiro em html, ou trocas pontuais em substituicoes (cada trecho antigo precisa aparecer uma vez só). Informe versao_base (a versão que você leu) para não sobrescrever uma mudança feita no meio tempo.',
    entrada: () => z.object({ id: id('ID do artefato.'), html: htmlArtefato().optional(),
      substituicoes: z.array(z.object({ antigo: z.string().min(1).describe('Trecho exato do HTML atual (único).'), novo: z.string().describe('O que entra no lugar (vazio apaga).') }).strict()).min(1).max(50).optional().describe('Trocas pontuais, aplicadas em ordem.'),
      versao_base: z.number().int().positive().optional().describe('A versão que você leu.'), titulo: z.string().trim().min(1).max(500).optional().describe('Novo nome (opcional).'),
      icone: z.string().trim().max(16).optional().describe('Novo emoji (opcional).'), resumo: z.string().trim().min(1).max(300).describe('O que mudou nesta versão, em uma frase.') }).strict(),
    executar: async ({ ctx, e, origem }) => {
      if (!e.html === !e.substituicoes) throw new NotasError(400, 'Envie html (o documento inteiro) ou substituicoes (trocas pontuais), um dos dois.')
      let novo = e.html, versaoBase = e.versao_base
      if (e.substituicoes) {
        const atual = await lerArtefato(ctx, e.id)
        if (versaoBase !== undefined && versaoBase !== atual.versao) throw new NotasError(409, `O artefato mudou desde a versão ${versaoBase} (agora está na ${atual.versao}). Leia de novo antes de gravar.`)
        const r = aplicarSubstituicoes(atual.html, e.substituicoes)
        if (!r.ok) throw new NotasError(400, r.erro)
        novo = r.valor; versaoBase = atual.versao
      }
      return { artefato: resumoArtefato(await atualizarArtefato(ctx, e.id, { html: novo, titulo: e.titulo, icone: e.icone, resumo: e.resumo, versaoBase }), origem) }
    } }),
  op({ id: 'artefatos.listar', ferramenta: 'notas_listar_artefatos', grupo: 'Artefatos', titulo: 'Listar artefatos', metodo: 'GET', caminho: '/artefatos', escopo: 'leitura',
    descricao: 'Os artefatos que você pode ver, os editados mais recentemente primeiro (sem o HTML). busca filtra pelo nome ou pelo texto.',
    entrada: () => z.object({ busca: z.string().trim().max(200).optional().describe('Parte do nome ou do texto do artefato.'), limite: z.number().int().min(1).max(100).default(30).describe('Quantos artefatos trazer (até 100).') }).strict(),
    executar: async ({ ctx, e, origem }) => ({ artefatos: (await listarArtefatos(ctx, { busca: e.busca, limite: e.limite })).map(a => ({ id: a.id, titulo: a.titulo, icone: a.icone ?? undefined, espaco: a.espaco,
      pagina_mae_id: a.parent_id ?? undefined, versao: a.versao, tamanho_kb: Math.ceil(Number(a.tamanho) / 1024), atualizado_em: a.atualizado_em, link: `${origem}/${a.parent_id ? 'notas' : 'artefatos'}/${a.id}` })) }) }),
  op({ id: 'artefatos.versoes', grupo: 'Artefatos', titulo: 'Versões de um artefato', metodo: 'GET', caminho: '/artefatos/{id}/versoes', escopo: 'leitura',
    descricao: 'As versões guardadas de um artefato, com o resumo de cada uma.', entrada: () => z.object({ id: id('ID do artefato.') }).strict(),
    executar: async ({ ctx, e }) => ({ versoes: await versoesDoArtefato(ctx, e.id) }) }),
]

function htmlArtefato() {
  return z.string().min(1).max(LIMITE_HTML).describe('Documento HTML completo e autossuficiente (CSS e JS inline). Bibliotecas só de cdnjs.cloudflare.com, cdn.jsdelivr.net ou unpkg.com; sem fetch/XHR (a rede fica bloqueada): coloque os dados no próprio HTML.')
}
function novaOpcao(nome: string, tipo: string): Opcao {
  const cores = ['cinza', 'azul', 'verde', 'amarelo', 'laranja', 'vermelho', 'roxo', 'rosa', 'marrom'] as const
  return { id: novoId(), nome, cor: cores[Math.floor(Math.random() * cores.length)], ...(tipo === 'status' ? { grupo: 'a_fazer' as const } : {}) }
}
function novaPropriedade(nome: string, tipo: string, opcoes?: string[]): Propriedade {
  return { id: novoId(), nome, tipo: tipo as Propriedade['tipo'], ...(opcoes?.length ? { opcoes: opcoes.map(o => novaOpcao(o, tipo)) } : {}) }
}

export const operacaoNotas = new Map(OPERACOES_NOTAS.map(o => [o.id, o]))
