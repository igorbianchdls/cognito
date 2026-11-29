// As operações do Analytics, escritas uma vez só. Cada uma tem nome, descrição, parâmetros validados (com descrição em
// cada campo) e o que executa, como a pessoa (as regras de acesso valem). Daqui saem a API v1 (rotas HTTP com login ou
// chave), as ferramentas do conector do Claude/ChatGPT (mcpcore), a especificação OpenAPI e o CLI.
import { z } from 'zod'
import { CAMPOS, consulta as consultaSchema, type Consulta, type ConsultaFunil, type Filtro } from '../shared/consulta'
import { verificarDoSite } from './alertas'
import { alterar, apagar, criar, ler, listar } from './dados'
import { resultadoExperimento } from './flags'
import { apagarGravacao, lerGravacao, listarGravacoes } from './gravacoes'
import { caminhos, ciclo, correlacaoFunil, eventosConhecidos, executar as executarConsulta, frequencia, funil, instalacao, mapaDeCalor, membrosDaCoorte,
  paginasComCliques, pessoa, pessoas, pessoasDoEvento, pessoasDoFunil, propriedadesConhecidas, retencao, tendencia, valoresDoCampo } from './motor'
import { AnalyticsError, type Contexto, type Db } from './pg'
import { conta, contas, erros, errosPorDia, previsaoCompra, resultadoPesquisa, rodarSqlEm, sobreposicao } from './produto'
import { relatorio } from './web'

export type Escopo = 'leitura' | 'escrita'
type Site = { id: string; workspace_id: string; name: string }
/** origem: o endereço do Otto (https://ottogestao.com.br em produção), para códigos e links. */
type Exec<E> = { db: Db; ctx: Contexto; site: Site; e: E; origem: string }
export type Operacao = {
  id: string; ferramenta: string; titulo: string; descricao: string; grupo: string
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; caminho: string; escopo: Escopo; porSite: boolean
  entrada: () => z.AnyZodObject
  /** Escritas de impacto no site real: o conector mostra a prévia e pede confirmação (a API executa direto). */
  impacto?: (e: Record<string, unknown>) => string | null
  executar: (x: Exec<Record<string, unknown>>) => Promise<unknown>
}
function op<S extends z.AnyZodObject>(o: Omit<Operacao, 'entrada' | 'executar' | 'impacto' | 'porSite'> & { porSite?: boolean; entrada: () => S
  impacto?: (e: z.infer<S>) => string | null; executar: (x: Exec<z.infer<S>>) => Promise<unknown> }): Operacao {
  return { porSite: true, ...o } as unknown as Operacao
}

// ---------------------------------------------------------------- campos comuns (sempre fábricas: cada operação tem o seu)

/** Período em datas do Brasil (AAAA-MM-DD, fim incluído); sem datas, os últimos N dias até hoje. */
export function periodo(de?: string, ate?: string, dias = 30) {
  const inicioDoDia = (d: string) => new Date(`${d}T00:00:00-03:00`)
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10)
  const fim = new Date(inicioDoDia(ate ?? hoje).getTime() + 86400000)
  const inicio = de ? inicioDoDia(de) : new Date(fim.getTime() - dias * 86400000)
  if (!(fim > inicio)) throw new AnalyticsError('O fim do período precisa ser depois do início.')
  if (fim.getTime() - inicio.getTime() > 400 * 86400000) throw new AnalyticsError('Use um período de até 400 dias.')
  return { de: inicio, ate: fim }
}
const datas = () => ({
  de: z.string().date().optional().describe('Início do período (AAAA-MM-DD, horário de Brasília). Padrão: 30 dias atrás.'),
  ate: z.string().date().optional().describe('Fim do período, incluído (AAAA-MM-DD). Padrão: hoje.'),
})
const CAMPO_DESC = `Campo: ${Object.keys(CAMPOS).filter(c => c !== 'evento').join(', ')}, evento, prop:<nome> (propriedade do evento) ou coorte (valor = id da coorte).`
const filtros = (o = 'Filtros (todos precisam valer).') => z.array(z.object({
  campo: z.string().min(1).max(80).describe(CAMPO_DESC),
  op: z.enum(['igual', 'diferente', 'contem', 'nao_contem', 'existe', 'nao_existe', 'maior', 'menor']).default('igual').describe('Como comparar.'),
  valor: z.string().max(500).optional().describe('Valor a comparar (não usado em existe/nao_existe).'),
}).strict()).max(10).default([]).describe(o)
const evento = (d = 'Evento, ex.: $pageview (página vista), $autocapture (clique), compra, assinou. $todos = qualquer evento.') => z.string().min(1).max(120).describe(d)
const texto = (max: number, d: string) => z.string().trim().min(1).max(max).describe(d)
const id = (d: string) => z.string().uuid().describe(d)
const limite = (padrao = 50, max = 500) => z.number().int().min(1).max(max).default(padrao).describe(`Quantos itens (até ${max}).`)

const paraFiltros = (fs: { campo: string; op: string; valor?: string }[]): Filtro[] => fs.map(f => f.campo === 'coorte'
  ? { campo: 'coorte', op: f.op === 'diferente' ? 'diferente' : 'igual', valor: f.valor ?? '' } as Filtro
  : { campo: f.campo, op: f.op, valor: f.valor } as Filtro)
/** Domínios sem https://, caminho ou repetidos; o que não parece domínio fica de fora. */
const limparDominios = (l: string[]) => [...new Set(l.map(d => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$|^localhost(:\d+)?$/.test(d)))]
const iso = (p: { de: Date; ate: Date }) => ({ de: p.de.toISOString(), ate: p.ate.toISOString() })
const doSite = <T extends { property_id?: string }>(linha: T, site: Site) => { if (linha.property_id !== site.id) throw new AnalyticsError('Não encontrado neste site.', 404); return linha }

// ---------------------------------------------------------------- como cada tipo de consulta é descrito (usado por consultas e insights)

const definicoes = {
  tendencia: () => z.object({
    series: z.array(z.object({ evento: evento(), metrica: z.enum(['total', 'pessoas', 'sessoes', 'contas']).default('total').describe('Contar eventos, pessoas, sessões ou contas (empresas).'),
      nome: z.string().max(80).optional().describe('Nome da série no gráfico.'), filtros: filtros('Filtros só desta série.') }).strict()).min(1).max(5).describe('Até 5 séries.'),
    intervalo: z.enum(['hora', 'dia', 'semana', 'mes']).default('dia').describe('Agrupamento no tempo.'),
    quebra: z.string().max(80).optional().describe('Dividir por um campo (canal, origem, aparelho, pais, cidade, pagina, prop:<nome>…): as 10 maiores.'),
    filtros: filtros(), comparar: z.boolean().default(false).describe('Também o período anterior de mesmo tamanho.'), ...datas(),
  }).strict(),
  funil: () => z.object({
    passos: z.array(z.object({ evento: evento('Evento do passo.'), nome: z.string().max(80).optional().describe('Nome do passo.'), filtros: filtros('Filtros do passo, ex.: pagina igual /precos.') }).strict())
      .min(2).max(10).describe('Os passos, em ordem.'),
    janela_dias: z.number().int().min(1).max(90).default(7).describe('Prazo para completar o funil, em dias.'),
    quebra: z.string().max(80).optional().describe('Quebrar o resultado por um campo.'), filtros: filtros(), ...datas(),
  }).strict(),
  retencao: () => z.object({
    evento_inicial: evento('Evento que coloca a pessoa na coorte (padrão: página vista).').default('$pageview'),
    evento_retorno: evento('Evento que conta como volta (padrão: página vista).').default('$pageview'),
    intervalo: z.enum(['dia', 'semana', 'mes']).default('semana').describe('Tamanho de cada período.'),
    periodos: z.number().int().min(2).max(12).default(8).describe('Quantos períodos acompanhar.'), filtros: filtros(), ...datas(),
  }).strict(),
  caminhos: () => z.object({
    pagina: z.string().max(500).optional().describe('Página de partida (ou de chegada), ex.: /precos. Vazio: início da sessão.'),
    direcao: z.enum(['depois', 'antes']).default('depois').describe('Para onde vão depois, ou de onde vêm antes.'),
    passos: z.number().int().min(2).max(6).default(4).describe('Quantos passos.'), filtros: filtros(), ...datas(),
  }).strict(),
  ciclo: () => z.object({ evento: evento(), intervalo: z.enum(['dia', 'semana', 'mes']).default('semana').describe('Tamanho de cada período.'), filtros: filtros(), ...datas() }).strict(),
  frequencia: () => z.object({ evento: evento(), intervalo: z.enum(['semana', 'mes']).default('semana').describe('Contar dias de cada semana ou de cada mês.'), filtros: filtros(), ...datas() }).strict(),
}
type Tipo = keyof typeof definicoes
/** As entradas simples (datas do Brasil, filtros) viram a consulta do motor, validada. */
export function montarConsulta(tipo: Tipo, entrada: Record<string, unknown>): Consulta {
  const e = definicoes[tipo]().parse(entrada) as Record<string, unknown> & { de?: string; ate?: string; filtros: { campo: string; op: string; valor?: string }[] }
  const p = iso(periodo(e.de, e.ate)), f = paraFiltros(e.filtros)
  const fs = (x: { filtros?: { campo: string; op: string; valor?: string }[] }) => paraFiltros(x.filtros ?? [])
  const base = { ...p, filtros: f }
  switch (tipo) {
    case 'tendencia': return consultaSchema.parse({ tipo, ...base, series: (e.series as { evento: string; metrica: string; nome?: string; filtros: [] }[]).map(s => ({ ...s, filtros: fs(s) })), intervalo: e.intervalo, quebra: e.quebra, comparar: e.comparar })
    case 'funil': return consultaSchema.parse({ tipo, ...base, passos: (e.passos as { evento: string; nome?: string; filtros: [] }[]).map(s => ({ ...s, filtros: fs(s) })), janela_dias: e.janela_dias, quebra: e.quebra })
    case 'retencao': return consultaSchema.parse({ tipo, ...base, inicial: { evento: e.evento_inicial, filtros: [] }, retorno: { evento: e.evento_retorno, filtros: [] }, intervalo: e.intervalo, periodos: e.periodos })
    case 'caminhos': return consultaSchema.parse({ tipo, ...base, pagina: e.pagina, direcao: e.direcao, passos: e.passos })
    case 'ciclo': return consultaSchema.parse({ tipo, ...base, evento: e.evento, intervalo: e.intervalo })
    case 'frequencia': return consultaSchema.parse({ tipo, ...base, evento: e.evento, intervalo: e.intervalo })
  }
}
/** Um insight salvo guarda o período como tamanho (ex.: 30 dias): roda sempre nos últimos N dias até hoje. */
const noPeriodoAtual = (c: Consulta, dias?: number) => {
  const n = dias ?? Math.max(1, Math.round((new Date(c.ate).getTime() - new Date(c.de).getTime()) / 86400000))
  return { ...c, ...iso(periodo(undefined, undefined, n)) } as Consulta
}

const RELATORIOS = ['totais', 'resumo', 'canais', 'origens', 'campanhas', 'paginas', 'entradas', 'aparelhos', 'cidades', 'novos', 'buscas', 'saidas', 'eventos', 'loja', 'produtos', 'atribuicao', 'caminhos-canais'] as const

// ---------------------------------------------------------------- as operações

export const OPERACOES: Operacao[] = [
  // ----- sites
  op({ id: 'sites.listar', ferramenta: 'analytics_listar_sites', grupo: 'Sites', titulo: 'Sites e apps medidos', metodo: 'GET', caminho: '/sites', escopo: 'leitura', porSite: false,
    descricao: 'Sites e apps que a empresa mede, com domínios, configurações (cliques automáticos, gravação, IPs da equipe) e a chave pública. Comece por aqui: os outros pedidos usam o site_id.',
    entrada: () => z.object({}).strict(),
    executar: async ({ db }) => ({ sites: await listar(db, 'sites') }) }),
  op({ id: 'sites.criar', ferramenta: 'analytics_criar_site', grupo: 'Sites', titulo: 'Cadastrar site ou app', metodo: 'POST', caminho: '/sites', escopo: 'escrita', porSite: false,
    descricao: 'Cadastra um site ou app para medir e devolve a chave pública e o código para colar antes de </head>.',
    entrada: () => z.object({ nome: texto(80, 'Nome, ex.: Site da loja.'), tipo: z.enum(['site', 'app']).default('site').describe('Site (navegador) ou app (celular, servidor).'),
      dominios: z.array(z.string().max(253).describe('Domínio, ex.: minhaloja.com.br (subdomínios entram junto).')).max(20).default([]).describe('Domínios que podem enviar eventos.'),
      pedir_consentimento: z.boolean().default(false).describe('Só lembrar o visitante depois de otto.consent(true).') }).strict(),
    executar: async ({ db, ctx, e, origem }) => {
      const s = await criar(db, ctx, 'sites', { name: e.nome, kind: e.tipo, domains: limparDominios(e.dominios), require_consent: e.pedir_consentimento }) as { public_key: string; require_consent: boolean }
      return { site: s, codigo: `<script async src="${origem}/otto.js" data-key="${s.public_key}"${s.require_consent ? ' data-consent="required"' : ''}></script>` }
    } }),
  op({ id: 'sites.alterar', ferramenta: 'analytics_editar_site', grupo: 'Sites', titulo: 'Editar site ou app', metodo: 'PATCH', caminho: '/sites/{site}', escopo: 'escrita',
    descricao: 'Muda nome, domínios, consentimento, cliques automáticos, gravação de sessões (% das sessões) ou os IPs da equipe que não contam.',
    entrada: () => z.object({ nome: z.string().trim().min(1).max(80).optional().describe('Novo nome.'), dominios: z.array(z.string().max(253).describe('Domínio.')).max(20).optional().describe('Lista completa de domínios (substitui).'),
      pedir_consentimento: z.boolean().optional().describe('Pedir consentimento.'), cliques_automaticos: z.boolean().optional().describe('Capturar cliques e rolagem sozinho.'),
      gravacao_pct: z.number().int().min(0).max(100).optional().describe('% das sessões gravadas (0 desliga).'), esconder_texto_na_gravacao: z.boolean().optional().describe('Esconder todo o texto nas gravações.'),
      ips_da_equipe: z.array(z.string().max(45).describe('IP.')).max(50).optional().describe('IPs que não contam (lista completa).') }).strict(),
    executar: async ({ db, site, e }) => ({ site: await alterar(db, 'sites', site.id, { name: e.nome, domains: e.dominios && limparDominios(e.dominios), require_consent: e.pedir_consentimento, autocapture: e.cliques_automaticos,
      replay_sample: e.gravacao_pct, replay_mask_text: e.esconder_texto_na_gravacao, excluded_ips: e.ips_da_equipe }) }) }),
  op({ id: 'sites.instalacao', ferramenta: 'analytics_verificar_instalacao', grupo: 'Sites', titulo: 'Verificar instalação', metodo: 'GET', caminho: '/sites/{site}/instalacao', escopo: 'leitura',
    descricao: 'Confere se o site está mandando eventos: o último, quantos na última hora e no dia, e de quais endereços. Sem eventos, diga o que conferir (código antes de </head>, domínios, bloqueador de anúncio).',
    entrada: () => z.object({}).strict(), executar: async ({ db, site }) => instalacao(db, site.id) }),
  op({ id: 'sites.codigo_eventos', ferramenta: 'analytics_gerar_codigo_eventos', grupo: 'Sites', titulo: 'Gerar código de eventos', metodo: 'POST', caminho: '/codigo-eventos', escopo: 'leitura', porSite: false,
    descricao: 'Gera o JavaScript para rastrear ações (clique num botão, envio de formulário, abrir uma página ou chamada manual) com otto.track, para colar depois do código de instalação.',
    entrada: () => z.object({ acoes: z.array(z.object({ evento: z.string().regex(/^[a-z0-9_.:-]{1,120}$/).describe('Nome do evento, minúsculas e sem espaços, ex.: clicou_comprar.'),
      quando: z.enum(['clique', 'envio_formulario', 'abrir_pagina', 'manual']).describe('O que dispara o evento.'),
      seletor: z.string().max(200).optional().describe('Clique e formulário: seletor CSS, ex.: #comprar.'), pagina: z.string().max(500).optional().describe('Abrir página: o caminho, ex.: /obrigado.'),
      propriedades: z.record(z.union([z.string().max(200), z.number(), z.boolean()])).optional().describe('Propriedades fixas, ex.: { "plano": "pro" }.') }).strict()).min(1).max(20).describe('As ações a rastrear.') }).strict(),
    executar: async ({ e }) => {
      const linhas = e.acoes.map(a => {
        const call = `otto.track(${JSON.stringify(a.evento)}${a.propriedades ? `, ${JSON.stringify(a.propriedades)}` : ''})`
        if (a.quando === 'manual') return `// ${a.evento}: chame no ponto certo do seu código\n${call}`
        if (a.quando === 'abrir_pagina') { if (!a.pagina) throw new AnalyticsError(`Informe a página de ${a.evento}.`); return `// ${a.evento}: ao abrir ${a.pagina}\nif (location.pathname === ${JSON.stringify(a.pagina)}) ${call}` }
        if (!a.seletor) throw new AnalyticsError(`Informe o seletor de ${a.evento}.`)
        return `// ${a.evento}: ${a.quando === 'clique' ? 'clique em' : 'envio de'} ${a.seletor}\ndocument.addEventListener(${JSON.stringify(a.quando === 'clique' ? 'click' : 'submit')}, function (e) {\n  if (e.target instanceof Element && e.target.closest(${JSON.stringify(a.seletor)})) ${call}\n}, true)`
      })
      return { codigo: `<script>\nwindow.otto = window.otto || [];\nwindow.addEventListener('load', function () {\n${linhas.join('\n\n').split('\n').map(l => '  ' + l).join('\n')}\n})\n</script>`, onde_colar: 'Depois do código do otto.js, antes de </body>.' }
    } }),
  op({ id: 'sites.link_campanha', ferramenta: 'analytics_criar_link_campanha', grupo: 'Sites', titulo: 'Criar link de campanha', metodo: 'POST', caminho: '/link-campanha', escopo: 'leitura', porSite: false,
    descricao: 'Monta o link com UTM para anúncios, posts e e-mails no padrão que os relatórios entendem (minúsculas, sem acentos, com hífens).',
    entrada: () => z.object({ url: z.string().url().max(2000).describe('Página de destino.'), fonte: texto(60, 'De onde vem: instagram, google, newsletter…'), meio: texto(60, 'Tipo: social, cpc (anúncio pago), email…'),
      campanha: texto(100, 'Nome da campanha, ex.: Natal 2026.'), conteudo: z.string().max(100).optional().describe('Variação do anúncio, ex.: video-a.'), termo: z.string().max(100).optional().describe('Palavra-chave (anúncios de busca).') }).strict(),
    executar: async ({ e }) => {
      const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      const u = new URL(e.url)
      for (const [k, v] of [['utm_source', e.fonte], ['utm_medium', e.meio], ['utm_campaign', e.campanha], ['utm_content', e.conteudo], ['utm_term', e.termo]] as const) if (v && slug(v)) u.searchParams.set(k, slug(v))
      return { link: u.toString(), campanha: slug(e.campanha) }
    } }),

  // ----- relatórios
  op({ id: 'relatorios.ler', ferramenta: 'analytics_relatorio', grupo: 'Relatórios', titulo: 'Relatório de visitas e marketing', metodo: 'GET', caminho: '/sites/{site}/relatorios/{nome}', escopo: 'leitura',
    descricao: 'Os relatórios do painel geral, por sessão: totais (visitantes, sessões, engajamento, rejeição, novos e recorrentes, receita), resumo por dia, canais (Busca orgânica, Social pago, E-mail, Direto…), origens, campanhas, páginas (com tempo engajado), entradas, aparelhos, cidades, novos, buscas no site, links externos e downloads (saidas), eventos, loja (pedidos, receita, ticket), produtos, atribuição de conversões por canal (modelo ultimo, primeiro ou linear) e caminhos de canais até a conversão. Aceita segmento.',
    entrada: () => z.object({ nome: z.enum(RELATORIOS).describe('Qual relatório.'), ...datas(), segmento: filtros('Mostrar só as visitas que atendem (ex.: canal igual Busca orgânica, aparelho igual mobile).'),
      modelo: z.enum(['ultimo', 'primeiro', 'linear']).default('ultimo').describe('Atribuição: modelo de crédito.'), conversao: z.string().max(120).default('compra').describe('Atribuição: evento de conversão.') }).strict(),
    executar: async ({ db, site, e }) => ({ relatorio: e.nome, periodo: { de: e.de, ate: e.ate }, linhas: await relatorio(db, e.nome, { ids: [site.id], ...periodo(e.de, e.ate), filtros: paraFiltros(e.segmento) }, { modelo: e.modelo, conversao: e.conversao }) }) }),
  op({ id: 'relatorios.comparar', ferramenta: 'analytics_comparar_periodos', grupo: 'Relatórios', titulo: 'Comparar com o período anterior', metodo: 'GET', caminho: '/sites/{site}/comparacao', escopo: 'leitura',
    descricao: 'Os totais do período (visitantes, sessões, páginas, engajamento, novos, compras, receita) lado a lado com o período anterior de mesmo tamanho, com a variação em %.',
    entrada: () => z.object({ ...datas(), segmento: filtros('Segmento.') }).strict(),
    executar: async ({ db, site, e }) => {
      const agora = periodo(e.de, e.ate), t = agora.ate.getTime() - agora.de.getTime(), antes = { de: new Date(agora.de.getTime() - t), ate: agora.de }, f = paraFiltros(e.segmento)
      const [a] = await relatorio(db, 'totais', { ids: [site.id], ...agora, filtros: f }) as Record<string, number>[]
      const [b] = await relatorio(db, 'totais', { ids: [site.id], ...antes, filtros: f }) as Record<string, number>[]
      return { metricas: Object.keys(a ?? {}).map(k => ({ metrica: k, atual: a[k], anterior: b?.[k] ?? null, variacao_pct: b?.[k] ? Math.round((Number(a[k]) - Number(b[k])) / Number(b[k]) * 1000) / 10 : null })) }
    } }),
  op({ id: 'relatorios.tempo_real', ferramenta: 'analytics_tempo_real', grupo: 'Relatórios', titulo: 'Tempo real', metodo: 'GET', caminho: '/sites/{site}/tempo-real', escopo: 'leitura',
    descricao: 'Quem está no site agora (últimos 5 minutos) e os últimos 30 minutos: pessoas por minuto, páginas, canais, eventos e lugares.',
    entrada: () => z.object({}).strict(), executar: async ({ db, site }) => (await relatorio(db, 'tempo-real', { ids: [site.id], ...periodo() }))[0] }),

  // ----- consultas
  op({ id: 'consultas.tendencia', ferramenta: 'analytics_tendencia', grupo: 'Consultas', titulo: 'Tendência', metodo: 'POST', caminho: '/sites/{site}/consultas/tendencia', escopo: 'leitura',
    descricao: 'Um ou mais eventos ao longo do tempo (total, pessoas, sessões ou contas), por hora, dia, semana ou mês, com filtros, quebra por um campo e comparação com o período anterior.',
    entrada: definicoes.tendencia, executar: async ({ db, site, e }) => tendencia(db, montarConsulta('tendencia', e) as never, site.id) }),
  op({ id: 'consultas.funil', ferramenta: 'analytics_funil', grupo: 'Consultas', titulo: 'Funil de conversão', metodo: 'POST', caminho: '/sites/{site}/consultas/funil', escopo: 'leitura',
    descricao: 'Quantas pessoas passam por cada passo em ordem e dentro da janela, a conversão de cada passo, o tempo mediano entre eles e, se pedir, quebrado por um campo.',
    entrada: definicoes.funil, executar: async ({ db, site, e }) => funil(db, montarConsulta('funil', e) as ConsultaFunil, site.id) }),
  op({ id: 'consultas.retencao', ferramenta: 'analytics_retencao', grupo: 'Consultas', titulo: 'Retenção', metodo: 'POST', caminho: '/sites/{site}/consultas/retencao', escopo: 'leitura',
    descricao: 'Das pessoas que começaram em cada período, quantas voltaram nos períodos seguintes (em %).',
    entrada: definicoes.retencao, executar: async ({ db, site, e }) => retencao(db, montarConsulta('retencao', e) as never, site.id) }),
  op({ id: 'consultas.caminhos', ferramenta: 'analytics_caminhos', grupo: 'Consultas', titulo: 'Caminhos', metodo: 'POST', caminho: '/sites/{site}/consultas/caminhos', escopo: 'leitura',
    descricao: 'Para onde as pessoas vão depois de uma página (ou de onde vêm antes), passo a passo, com quantas sessões em cada ligação.',
    entrada: definicoes.caminhos, executar: async ({ db, site, e }) => caminhos(db, montarConsulta('caminhos', e) as never, site.id) }),
  op({ id: 'consultas.ciclo', ferramenta: 'analytics_ciclo_de_vida', grupo: 'Consultas', titulo: 'Ciclo de vida', metodo: 'POST', caminho: '/sites/{site}/consultas/ciclo', escopo: 'leitura',
    descricao: 'Em cada período: quem fez o evento pela primeira vez (novos), quem continuou, quem voltou depois de sumir e quem ficou dormente (número negativo).',
    entrada: definicoes.ciclo, executar: async ({ db, site, e }) => ciclo(db, montarConsulta('ciclo', e) as never, site.id) }),
  op({ id: 'consultas.frequencia', ferramenta: 'analytics_frequencia', grupo: 'Consultas', titulo: 'Frequência (hábito)', metodo: 'POST', caminho: '/sites/{site}/consultas/frequencia', escopo: 'leitura',
    descricao: 'Quantas pessoas fizeram o evento em 1, 2, 3… dias diferentes de cada semana ou mês: mostra se o uso virou hábito.',
    entrada: definicoes.frequencia, executar: async ({ db, site, e }) => frequencia(db, montarConsulta('frequencia', e) as never, site.id) }),
  op({ id: 'consultas.correlacao', ferramenta: 'analytics_correlacao_funil', grupo: 'Consultas', titulo: 'O que separa quem converte de quem desiste', metodo: 'POST', caminho: '/sites/{site}/consultas/correlacao', escopo: 'leitura',
    descricao: 'Num funil, os eventos e páginas mais ligados a converter e a desistir, com a % de cada grupo e quantas vezes mais comum. É correlação, não causa.',
    entrada: definicoes.funil, executar: async ({ db, site, e }) => correlacaoFunil(db, montarConsulta('funil', e) as ConsultaFunil, site.id) }),
  op({ id: 'consultas.pessoas_do_evento', ferramenta: 'analytics_quem_fez', grupo: 'Consultas', titulo: 'Quem fez (pessoas de um número)', metodo: 'POST', caminho: '/sites/{site}/consultas/pessoas', escopo: 'leitura',
    descricao: 'As pessoas por trás de um número: quem fez um evento no período (com filtros), com quantas vezes e quando. Use depois de uma tendência para ver quem está numa barra (passe de e ate do dia ou semana da barra).',
    entrada: () => z.object({ evento: evento(), filtros: filtros(), ...datas(), limite: limite(100) }).strict(),
    executar: async ({ db, site, e }) => pessoasDoEvento(db, site.id, { evento: e.evento, filtros: paraFiltros(e.filtros), ...iso(periodo(e.de, e.ate)), limite: e.limite }) }),
  op({ id: 'consultas.pessoas_do_funil', ferramenta: 'analytics_quem_no_funil', grupo: 'Consultas', titulo: 'Quem chegou ou desistiu num passo do funil', metodo: 'POST', caminho: '/sites/{site}/consultas/funil/pessoas', escopo: 'leitura',
    descricao: 'As pessoas de um passo do funil: as que chegaram nele, ou as que chegaram e desistiram antes do próximo. Os mesmos passos do analytics_funil.',
    entrada: () => definicoes.funil().extend({ passo: z.number().int().min(1).max(10).describe('Número do passo (1 = primeiro).'),
      situacao: z.enum(['chegaram', 'desistiram']).default('desistiram').describe('Quem chegou no passo, ou quem chegou e não seguiu.'), limite: limite(100) }),
    executar: async ({ db, site, e }) => { const { passo, situacao, limite: n, ...resto } = e; return pessoasDoFunil(db, montarConsulta('funil', resto) as ConsultaFunil, site.id, passo, situacao, n) } }),

  // ----- dados: SQL e catálogo
  op({ id: 'dados.sql', ferramenta: 'analytics_sql', grupo: 'Dados', titulo: 'Consulta SQL nos eventos', metodo: 'POST', caminho: '/sites/{site}/sql', escopo: 'leitura',
    descricao: 'Roda um SELECT (ou WITH) sobre `eventos` (event, "timestamp", person, distinct_id, user_id, group_id, session_id, path, url, title, utm_source, utm_medium, utm_campaign, referrer_host, device, browser, os, country, region, city, properties jsonb) e `contas` (conta, nome, dados) do site. Só leitura, 15 s, até 1000 linhas. Use quando as outras operações não respondem.',
    entrada: () => z.object({ sql: z.string().min(1).max(20000).describe("A consulta, sem ponto e vírgula. Ex.: SELECT path, count(*) FROM eventos WHERE event = '$pageview' GROUP BY 1 ORDER BY 2 DESC LIMIT 10") }).strict(),
    executar: async ({ db, site, e }) => rodarSqlEm(db, site.id, e.sql) }),
  op({ id: 'dados.eventos', ferramenta: 'analytics_eventos_e_propriedades', grupo: 'Dados', titulo: 'Eventos e propriedades conhecidos', metodo: 'GET', caminho: '/sites/{site}/eventos', escopo: 'leitura',
    descricao: 'Os eventos que o site mandou nos últimos 90 dias (com quantos) e as propriedades que eles trazem (de um evento, se pedir). Use antes de filtrar por prop:<nome>.',
    entrada: () => z.object({ evento: z.string().max(120).optional().describe('Só as propriedades deste evento.') }).strict(),
    executar: async ({ db, site, e }) => ({ eventos: await eventosConhecidos(db, site.id), propriedades: await propriedadesConhecidas(db, site.id, e.evento) }) }),
  op({ id: 'dados.valores', ferramenta: 'analytics_valores_de_campo', grupo: 'Dados', titulo: 'Valores de um campo', metodo: 'GET', caminho: '/sites/{site}/valores', escopo: 'leitura',
    descricao: 'Os valores mais comuns de um campo (ex.: as páginas, as cidades, os planos em prop:plano), com busca. Use para acertar o valor de um filtro.',
    entrada: () => z.object({ campo: z.string().min(1).max(80).describe(CAMPO_DESC), busca: z.string().max(100).default('').describe('Contém este texto.') }).strict(),
    executar: async ({ db, site, e }) => ({ valores: await valoresDoCampo(db, site.id, e.campo, e.busca) }) }),

  // ----- insights
  op({ id: 'insights.listar', ferramenta: 'analytics_listar_insights', grupo: 'Insights', titulo: 'Insights salvos', metodo: 'GET', caminho: '/sites/{site}/insights', escopo: 'leitura',
    descricao: 'Os gráficos, funis, retenções e caminhos salvos no site.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ insights: (await listar(db, 'insights', site.id) as { id: string; name: string; query: Consulta; view: string; updated_at: string }[]).map(i => ({ id: i.id, nome: i.name, tipo: i.query.tipo, visual: i.view, atualizado_em: i.updated_at })) }) }),
  op({ id: 'insights.rodar', ferramenta: 'analytics_rodar_insight', grupo: 'Insights', titulo: 'Rodar um insight salvo', metodo: 'GET', caminho: '/sites/{site}/insights/{insight_id}', escopo: 'leitura',
    descricao: 'Roda um insight salvo nos últimos N dias (padrão: o período com que foi salvo) e devolve o resultado.',
    entrada: () => z.object({ insight_id: id('Insight, de analytics_listar_insights.'), dias: z.number().int().min(1).max(400).optional().describe('Período em dias até hoje.') }).strict(),
    executar: async ({ db, site, e }) => { const i = doSite(await ler(db, 'insights', e.insight_id) as { property_id: string; name: string; query: Consulta }, site); return { insight: i.name, resultado: await executarConsulta(db, noPeriodoAtual(i.query, e.dias), site.id) } } }),
  op({ id: 'insights.criar', ferramenta: 'analytics_criar_insight', grupo: 'Insights', titulo: 'Criar insight', metodo: 'POST', caminho: '/sites/{site}/insights', escopo: 'escrita',
    descricao: 'Salva uma consulta como insight (aparece em Insights e pode ir para um painel). definicao tem os mesmos campos da operação do tipo (analytics_tendencia, analytics_funil…).',
    entrada: () => z.object({ nome: texto(120, 'Nome do insight.'), tipo: z.enum(['tendencia', 'funil', 'retencao', 'caminhos', 'ciclo', 'frequencia']).describe('Tipo da consulta.'),
      definicao: z.record(z.unknown()).describe('Os campos da consulta, como em analytics_tendencia (series, intervalo…) ou analytics_funil (passos, janela_dias…).'),
      visual: z.enum(['linha', 'area', 'barras', 'numero', 'tabela']).default('linha').describe('Como mostrar (tendência).') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ insight: await criar(db, ctx, 'insights', { property_id: site.id, name: e.nome, query: montarConsulta(e.tipo, e.definicao), view: e.visual }) }) }),
  op({ id: 'insights.alterar', ferramenta: 'analytics_alterar_insight', grupo: 'Insights', titulo: 'Alterar insight', metodo: 'PATCH', caminho: '/sites/{site}/insights/{insight_id}', escopo: 'escrita',
    descricao: 'Renomeia um insight, troca o visual ou a consulta inteira (tipo + definicao).',
    entrada: () => z.object({ insight_id: id('Insight.'), nome: z.string().trim().min(1).max(120).optional().describe('Novo nome.'), visual: z.enum(['linha', 'area', 'barras', 'numero', 'tabela']).optional().describe('Novo visual.'),
      tipo: z.enum(['tendencia', 'funil', 'retencao', 'caminhos', 'ciclo', 'frequencia']).optional().describe('Novo tipo (com definicao).'), definicao: z.record(z.unknown()).optional().describe('Nova consulta.') }).strict(),
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'insights', e.insight_id) as { property_id: string }, site)
      return { insight: await alterar(db, 'insights', e.insight_id, { name: e.nome, view: e.visual, query: e.tipo && e.definicao ? montarConsulta(e.tipo, e.definicao) : undefined }) } } }),
  op({ id: 'insights.apagar', ferramenta: 'analytics_apagar_insight', grupo: 'Insights', titulo: 'Apagar insight', metodo: 'DELETE', caminho: '/sites/{site}/insights/{insight_id}', escopo: 'escrita',
    descricao: 'Apaga um insight (sai também dos painéis).', entrada: () => z.object({ insight_id: id('Insight.') }).strict(),
    impacto: () => 'Apagar este insight? Ele sai dos painéis em que estiver.',
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'insights', e.insight_id) as { property_id: string }, site); return apagar(db, 'insights', e.insight_id) } }),

  // ----- painéis
  op({ id: 'paineis.listar', ferramenta: 'analytics_listar_paineis', grupo: 'Painéis', titulo: 'Painéis', metodo: 'GET', caminho: '/sites/{site}/paineis', escopo: 'leitura',
    descricao: 'Os painéis do site e quantos insights cada um tem.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ paineis: (await listar(db, 'paineis', site.id) as { id: string; name: string; items: unknown[] }[]).map(p => ({ id: p.id, nome: p.name, insights: p.items.length })) }) }),
  op({ id: 'paineis.rodar', ferramenta: 'analytics_rodar_painel', grupo: 'Painéis', titulo: 'Ver um painel', metodo: 'GET', caminho: '/sites/{site}/paineis/{painel_id}', escopo: 'leitura',
    descricao: 'Roda todos os insights de um painel nos últimos N dias e devolve os resultados em ordem.',
    entrada: () => z.object({ painel_id: id('Painel, de analytics_listar_paineis.'), dias: z.number().int().min(1).max(400).default(30).describe('Período em dias até hoje.') }).strict(),
    executar: async ({ db, site, e }) => {
      const p = doSite(await ler(db, 'paineis', e.painel_id) as { property_id: string; name: string; items: { insight_id: string }[] }, site)
      const itens = []
      for (const it of p.items) {
        const i = await ler(db, 'insights', it.insight_id).catch(() => null) as { name: string; query: Consulta } | null
        if (i) itens.push({ insight_id: it.insight_id, nome: i.name, resultado: await executarConsulta(db, noPeriodoAtual(i.query, e.dias), site.id) })
      }
      return { painel: p.name, itens }
    } }),
  op({ id: 'paineis.criar', ferramenta: 'analytics_criar_painel', grupo: 'Painéis', titulo: 'Criar painel', metodo: 'POST', caminho: '/sites/{site}/paineis', escopo: 'escrita',
    descricao: 'Cria um painel, já com insights se quiser.', entrada: () => z.object({ nome: texto(120, 'Nome do painel, ex.: Marketing.'),
      insights: z.array(id('Insight.')).max(40).default([]).describe('Insights para pôr no painel, em ordem.') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ painel: await criar(db, ctx, 'paineis', { property_id: site.id, name: e.nome, items: e.insights.map(i => ({ insight_id: i, largura: 1 })) }) }) }),
  op({ id: 'paineis.insights', ferramenta: 'analytics_organizar_painel', grupo: 'Painéis', titulo: 'Pôr ou tirar insights de um painel', metodo: 'PATCH', caminho: '/sites/{site}/paineis/{painel_id}', escopo: 'escrita',
    descricao: 'Adiciona ou tira insights de um painel, ou renomeia.', entrada: () => z.object({ painel_id: id('Painel.'), nome: z.string().trim().min(1).max(120).optional().describe('Novo nome.'),
      adicionar: z.array(id('Insight.')).max(40).default([]).describe('Insights a adicionar no fim.'), tirar: z.array(id('Insight.')).max(40).default([]).describe('Insights a tirar.') }).strict(),
    executar: async ({ db, site, e }) => {
      const p = doSite(await ler(db, 'paineis', e.painel_id) as { property_id: string; items: { insight_id: string; largura: number }[] }, site)
      const itens = [...p.items.filter(i => !e.tirar.includes(i.insight_id)), ...e.adicionar.filter(i => !p.items.some(x => x.insight_id === i)).map(i => ({ insight_id: i, largura: 1 }))]
      return { painel: await alterar(db, 'paineis', e.painel_id, { name: e.nome, items: itens }) }
    } }),
  op({ id: 'paineis.apagar', ferramenta: 'analytics_apagar_painel', grupo: 'Painéis', titulo: 'Apagar painel', metodo: 'DELETE', caminho: '/sites/{site}/paineis/{painel_id}', escopo: 'escrita',
    descricao: 'Apaga um painel (os insights continuam salvos).', entrada: () => z.object({ painel_id: id('Painel.') }).strict(),
    impacto: () => 'Apagar este painel? Os insights continuam salvos.',
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'paineis', e.painel_id) as { property_id: string }, site); return apagar(db, 'paineis', e.painel_id) } }),

  // ----- pessoas e contas
  op({ id: 'pessoas.listar', ferramenta: 'analytics_listar_pessoas', grupo: 'Pessoas', titulo: 'Pessoas', metodo: 'GET', caminho: '/sites/{site}/pessoas', escopo: 'leitura',
    descricao: 'Visitantes e usuários identificados (os de antes e depois do login contam como uma pessoa), da visita mais recente, com busca por id e filtro por coorte.',
    entrada: () => z.object({ busca: z.string().max(100).optional().describe('Parte do id ou do usuário.'), coorte_id: id('Só quem está nesta coorte.').optional(),
      pagina: z.number().int().min(0).max(1000).default(0).describe('Página (50 por página, começa em 0).') }).strict(),
    executar: async ({ db, site, e }) => pessoas(db, site.id, { busca: e.busca, coorte: e.coorte_id, pagina: e.pagina }) }),
  op({ id: 'pessoas.ver', ferramenta: 'analytics_ver_pessoa', grupo: 'Pessoas', titulo: 'Perfil e linha do tempo de uma pessoa', metodo: 'GET', caminho: '/sites/{site}/pessoas/{pessoa}', escopo: 'leitura',
    descricao: 'Tudo de uma pessoa: primeira e última vez, sessões, de onde veio, aparelho, dados do identify, os últimos 300 eventos e as gravações.',
    entrada: () => z.object({ pessoa: z.string().min(1).max(200).describe('Id da pessoa (de analytics_listar_pessoas) ou o usuário do identify.') }).strict(),
    executar: async ({ db, site, e }) => pessoa(db, site.id, e.pessoa) }),
  op({ id: 'contas.listar', ferramenta: 'analytics_listar_contas', grupo: 'Pessoas', titulo: 'Contas (empresas-clientes)', metodo: 'GET', caminho: '/sites/{site}/contas', escopo: 'leitura',
    descricao: 'As empresas-clientes (B2B, de otto.empresa) com pessoas, dias ativos nos últimos 30 dias, sessões, receita e última vez. Poucos dias ativos = risco de cancelar.',
    entrada: () => z.object({ busca: z.string().max(100).default('').describe('Parte do nome ou id.') }).strict(),
    executar: async ({ db, site, e }) => ({ contas: await contas(db, site.id, e.busca) }) }),
  op({ id: 'contas.ver', ferramenta: 'analytics_ver_conta', grupo: 'Pessoas', titulo: 'Uma conta', metodo: 'GET', caminho: '/sites/{site}/contas/{conta}', escopo: 'leitura',
    descricao: 'Uma empresa-cliente: dados, pessoas, uso por semana (12 semanas) e linha do tempo.',
    entrada: () => z.object({ conta: z.string().min(1).max(200).describe('Id da conta (de analytics_listar_contas).') }).strict(),
    executar: async ({ db, site, e }) => conta(db, site.id, e.conta) }),

  // ----- coortes
  op({ id: 'coortes.listar', ferramenta: 'analytics_listar_coortes', grupo: 'Coortes', titulo: 'Coortes', metodo: 'GET', caminho: '/sites/{site}/coortes', escopo: 'leitura',
    descricao: 'As coortes (grupos de pessoas por comportamento) do site, com as regras.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ coortes: await listar(db, 'coortes', site.id) }) }),
  op({ id: 'coortes.criar', ferramenta: 'analytics_criar_coorte', grupo: 'Coortes', titulo: 'Criar coorte', metodo: 'POST', caminho: '/sites/{site}/coortes', escopo: 'escrita',
    descricao: 'Cria uma coorte: pessoas que fizeram (ou não fizeram) eventos em N dias, ou que têm um valor num campo. Depois use em filtros (campo coorte) e em flags.',
    entrada: () => z.object({ nome: texto(120, 'Nome, ex.: Viu preços e não comprou.'), combinar: z.enum(['todas', 'qualquer']).default('todas').describe('Todas as regras precisam valer, ou qualquer uma.'),
      regras: z.array(z.object({ tipo: z.enum(['fez', 'nao_fez', 'propriedade']).describe('Fez um evento, não fez, ou tem um valor num campo.'), evento: z.string().max(120).optional().describe('fez/nao_fez: o evento.'),
        vezes: z.number().int().min(1).max(1000).optional().describe('fez: pelo menos quantas vezes (padrão 1).'), dias: z.number().int().min(1).max(400).optional().describe('fez/nao_fez: nos últimos N dias (padrão 30).'),
        campo: z.string().max(80).optional().describe(`propriedade: ${CAMPO_DESC}`), op: z.enum(['igual', 'diferente', 'contem', 'nao_contem', 'existe', 'nao_existe']).optional().describe('propriedade: como comparar.'),
        valor: z.string().max(500).optional().describe('propriedade: o valor.') }).strict()).min(1).max(10).describe('As regras.') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ coorte: await criar(db, ctx, 'coortes', { property_id: site.id, name: e.nome, rules: { combinar: e.combinar, regras: e.regras.map(r =>
      r.tipo === 'propriedade' ? { tipo: r.tipo, campo: r.campo, op: r.op ?? 'igual', valor: r.valor } : r.tipo === 'fez' ? { tipo: r.tipo, evento: r.evento, vezes: r.vezes ?? 1, dias: r.dias ?? 30, filtros: [] } : { tipo: r.tipo, evento: r.evento, dias: r.dias ?? 30 }) } }) }) }),
  op({ id: 'coortes.membros', ferramenta: 'analytics_membros_da_coorte', grupo: 'Coortes', titulo: 'Quem está numa coorte', metodo: 'GET', caminho: '/sites/{site}/coortes/{coorte_id}/membros', escopo: 'leitura',
    descricao: 'Quantas pessoas estão na coorte agora e algumas delas.', entrada: () => z.object({ coorte_id: id('Coorte.') }).strict(),
    executar: async ({ db, site, e }) => { const c = doSite(await ler(db, 'coortes', e.coorte_id) as { property_id: string; rules: never }, site); return membrosDaCoorte(db, site.id, c.rules) } }),
  op({ id: 'coortes.apagar', ferramenta: 'analytics_apagar_coorte', grupo: 'Coortes', titulo: 'Apagar coorte', metodo: 'DELETE', caminho: '/sites/{site}/coortes/{coorte_id}', escopo: 'escrita',
    descricao: 'Apaga uma coorte (filtros e flags que a usam deixam de achar ninguém).', entrada: () => z.object({ coorte_id: id('Coorte.') }).strict(),
    impacto: () => 'Apagar esta coorte? Filtros e flags que a usam deixam de encontrar pessoas.',
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'coortes', e.coorte_id) as { property_id: string }, site); return apagar(db, 'coortes', e.coorte_id) } }),

  // ----- flags
  ...flagsOps(),
  // ----- experimentos
  ...experimentosOps(),

  // ----- pesquisas
  op({ id: 'pesquisas.listar', ferramenta: 'analytics_listar_pesquisas', grupo: 'Pesquisas', titulo: 'Pesquisas', metodo: 'GET', caminho: '/sites/{site}/pesquisas', escopo: 'leitura',
    descricao: 'As pesquisas do site (NPS, notas, escolhas, texto), ligadas ou não.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ pesquisas: await listar(db, 'pesquisas', site.id) }) }),
  op({ id: 'pesquisas.resultados', ferramenta: 'analytics_resultados_pesquisa', grupo: 'Pesquisas', titulo: 'Resultados de uma pesquisa', metodo: 'GET', caminho: '/sites/{site}/pesquisas/{pesquisa_id}/resultados', escopo: 'leitura',
    descricao: 'Quantos viram e responderam, NPS (promotores e detratores), médias, contagem das escolhas e as respostas escritas.',
    entrada: () => z.object({ pesquisa_id: id('Pesquisa.') }).strict(),
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'pesquisas', e.pesquisa_id) as { property_id: string }, site); return resultadoPesquisa(db, e.pesquisa_id) } }),
  op({ id: 'pesquisas.criar', ferramenta: 'analytics_criar_pesquisa', grupo: 'Pesquisas', titulo: 'Criar pesquisa', metodo: 'POST', caminho: '/sites/{site}/pesquisas', escopo: 'escrita',
    descricao: 'Cria uma pesquisa (desligada; ligue com analytics_ligar_pesquisa). O otto.js mostra sozinho no canto da página.',
    entrada: () => z.object({ nome: texto(120, 'Nome, ex.: NPS.'), perguntas: z.array(z.object({ tipo: z.enum(['nps', 'escala', 'escolha', 'texto']).describe('NPS 0–10, nota 1–5, múltipla escolha ou texto.'),
      texto: texto(200, 'A pergunta.'), opcoes: z.array(z.string().trim().min(1).max(80).describe('Opção.')).max(8).optional().describe('escolha: as opções (2 a 8).') }).strict()).min(1).max(5).describe('Até 5 perguntas.'),
      paginas: z.array(z.string().max(300).describe('Caminho contém, ex.: /precos.')).max(10).default([]).describe('Em quais páginas (vazio = todas).'),
      atraso_s: z.number().int().min(0).max(600).default(5).describe('Aparece depois de N segundos.'), amostra_pct: z.number().int().min(1).max(100).default(100).describe('% dos visitantes que podem ver.'),
      so_identificados: z.boolean().default(false).describe('Só para quem se identificou.') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ pesquisa: await criar(db, ctx, 'pesquisas', { property_id: site.id, name: e.nome, ativo: false,
      perguntas: e.perguntas.map(p => p.tipo === 'escolha' ? { tipo: p.tipo, texto: p.texto, opcoes: p.opcoes ?? [] } : p.tipo === 'escala' ? { tipo: p.tipo, texto: p.texto, max: 5 } : { tipo: p.tipo, texto: p.texto }),
      alvo: { paginas: e.paginas, atraso_s: e.atraso_s, amostra: e.amostra_pct, so_identificados: e.so_identificados } }) }) }),
  op({ id: 'pesquisas.ligar', ferramenta: 'analytics_ligar_pesquisa', grupo: 'Pesquisas', titulo: 'Ligar ou parar pesquisa', metodo: 'POST', caminho: '/sites/{site}/pesquisas/{pesquisa_id}/estado', escopo: 'escrita',
    descricao: 'Liga a pesquisa (começa a aparecer para os visitantes) ou para.', entrada: () => z.object({ pesquisa_id: id('Pesquisa.'), ligada: z.boolean().describe('true liga, false para.') }).strict(),
    impacto: e => e.ligada ? 'Ligar a pesquisa? Ela começa a aparecer para os visitantes do site.' : null,
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'pesquisas', e.pesquisa_id) as { property_id: string }, site); return { pesquisa: await alterar(db, 'pesquisas', e.pesquisa_id, { ativo: e.ligada }) } } }),

  // ----- gravações, mapa, erros
  op({ id: 'gravacoes.listar', ferramenta: 'analytics_listar_gravacoes', grupo: 'Comportamento', titulo: 'Gravações de sessão', metodo: 'GET', caminho: '/sites/{site}/gravacoes', escopo: 'leitura',
    descricao: 'As sessões gravadas (mais recentes primeiro): quem, duração, páginas, cliques e cliques de raiva. Filtre por pessoa ou só as com raiva.',
    entrada: () => z.object({ pessoa: z.string().max(200).optional().describe('Só desta pessoa.'), so_com_raiva: z.boolean().default(false).describe('Só sessões com cliques de raiva.'),
      pagina: z.number().int().min(0).max(1000).default(0).describe('Página (30 por página).') }).strict(),
    executar: async ({ db, site, e }) => { const r = await listarGravacoes(db, site.id, { pessoa: e.pessoa, pagina: e.pagina }); return e.so_com_raiva ? { ...r, gravacoes: r.gravacoes.filter(g => Number((g as { raiva: number }).raiva) > 0) } : r } }),
  op({ id: 'gravacoes.ver', ferramenta: 'analytics_ver_gravacao', grupo: 'Comportamento', titulo: 'O que aconteceu numa sessão gravada', metodo: 'GET', caminho: '/sites/{site}/gravacoes/{sessao}', escopo: 'leitura',
    descricao: 'O resumo de uma gravação: a linha do tempo (páginas, cliques, cliques de raiva), os erros e avisos do console e as requisições de rede (com status e tempo). Para assistir, use o link.',
    entrada: () => z.object({ sessao: z.string().min(1).max(100).describe('Sessão (de analytics_listar_gravacoes).') }).strict(),
    executar: async ({ db, site, e, origem }) => {
      const g = await lerGravacao(db, site.id, e.sessao), inicio = g.eventos[0]?.timestamp ?? 0
      const proprios = (g.eventos as { type?: number }[]).filter(x => x.type === 5) as unknown as { timestamp: number; data: { tag: string; payload: Record<string, unknown> } }[]
      return { gravacao: g.gravacao, duracao_s: g.eventos.length ? Math.round((g.eventos[g.eventos.length - 1].timestamp - inicio) / 1000) : 0, linha_do_tempo: g.marcos,
        console: proprios.filter(x => x.data?.tag === 'console').map(x => ({ s: Math.round((x.timestamp - inicio) / 1000), ...x.data.payload })),
        rede: proprios.filter(x => x.data?.tag === 'rede').map(x => ({ s: Math.round((x.timestamp - inicio) / 1000), ...x.data.payload })),
        assistir: `${origem}/analytics/gravacoes?sessao=${encodeURIComponent(e.sessao)}` }
    } }),
  op({ id: 'gravacoes.apagar', ferramenta: 'analytics_apagar_gravacao', grupo: 'Comportamento', titulo: 'Apagar gravação', metodo: 'DELETE', caminho: '/sites/{site}/gravacoes/{sessao}', escopo: 'escrita',
    descricao: 'Apaga uma gravação (ex.: a pessoa pediu).', entrada: () => z.object({ sessao: z.string().min(1).max(100).describe('Sessão.') }).strict(),
    impacto: () => 'Apagar esta gravação? Não dá para desfazer.', executar: async ({ db, site, e }) => apagarGravacao(db, site.id, e.sessao) }),
  op({ id: 'mapa.paginas', ferramenta: 'analytics_paginas_com_cliques', grupo: 'Comportamento', titulo: 'Páginas com cliques (mapa de calor)', metodo: 'GET', caminho: '/sites/{site}/mapa/paginas', escopo: 'leitura',
    descricao: 'As páginas com cliques registrados nos últimos 90 dias (para o mapa de calor).', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ paginas: await paginasComCliques(db, site.id) }) }),
  op({ id: 'mapa.ver', ferramenta: 'analytics_mapa_de_calor', grupo: 'Comportamento', titulo: 'Mapa de calor de uma página', metodo: 'GET', caminho: '/sites/{site}/mapa', escopo: 'leitura',
    descricao: 'Numa página: os elementos mais clicados (com cliques de raiva), até onde as pessoas rolam (% em cada faixa) e quantas visitas. Por aparelho.',
    entrada: () => z.object({ pagina: z.string().min(1).max(500).describe('Caminho, ex.: /precos.'), aparelho: z.enum(['desktop', 'mobile', 'tablet']).default('desktop').describe('Aparelho.'),
      dias: z.number().int().min(1).max(400).default(30).describe('Últimos N dias.') }).strict(),
    executar: async ({ db, site, e }) => { const ate = new Date(), r = await mapaDeCalor(db, site.id, { pagina: e.pagina, aparelho: e.aparelho, de: new Date(ate.getTime() - e.dias * 86400000), ate })
      return { elementos: r.elementos, rolagem: r.rolagem, visitas: r.visitas, pontos: r.pontos.length } } }),
  op({ id: 'erros.listar', ferramenta: 'analytics_listar_erros', grupo: 'Comportamento', titulo: 'Erros do site', metodo: 'GET', caminho: '/sites/{site}/erros', escopo: 'leitura',
    descricao: 'Os erros de JavaScript que os visitantes tiveram, agrupados por mensagem e arquivo: quantas vezes, quantas pessoas, página, navegador, pilha, por dia e as sessões gravadas com o erro.',
    entrada: () => z.object({ dias: z.number().int().min(1).max(90).default(7).describe('Últimos N dias.') }).strict(),
    executar: async ({ db, site, e }) => { const ate = new Date(), de = new Date(ate.getTime() - e.dias * 86400000); return { erros: await erros(db, site.id, de, ate), por_dia: await errosPorDia(db, site.id, de, ate) } } }),

  // ----- alertas, anotações, ações, metas e definições
  op({ id: 'alertas.listar', ferramenta: 'analytics_listar_alertas', grupo: 'Acompanhamento', titulo: 'Alertas e disparos', metodo: 'GET', caminho: '/sites/{site}/alertas', escopo: 'leitura',
    descricao: 'Os alertas do site e os últimos disparos (quando algo fugiu do normal).', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ alertas: await listar(db, 'alertas', site.id), disparos: (await listar(db, 'disparos', site.id)).slice(0, 50) }) }),
  op({ id: 'alertas.criar', ferramenta: 'analytics_criar_alerta', grupo: 'Acompanhamento', titulo: 'Criar alerta', metodo: 'POST', caminho: '/sites/{site}/alertas', escopo: 'escrita',
    descricao: 'Cria um alerta conferido todo dia de manhã: uma métrica cai ou sobe X% contra a média dos 7 dias antes, ou fica abaixo/acima de um valor.',
    entrada: () => z.object({ nome: texto(120, 'Nome, ex.: Visitas caíram.'), metrica: z.enum(['visitantes', 'sessoes', 'paginas', 'evento', 'receita']).describe('O que acompanhar.'),
      evento: z.string().max(120).optional().describe('metrica evento: qual.'), condicao: z.enum(['cai', 'sobe', 'abaixo', 'acima']).describe('cai/sobe: % contra a média de 7 dias; abaixo/acima: valor.'),
      valor: z.number().min(0).max(1e12).describe('O % ou o valor.') }).strict(),
    executar: async ({ db, ctx, site, e }) => { if (e.metrica === 'evento' && !e.evento) throw new AnalyticsError('Informe o evento.')
      return { alerta: await criar(db, ctx, 'alertas', { property_id: site.id, name: e.nome, metrica: e.metrica, evento: e.metrica === 'evento' ? e.evento : null, condicao: e.condicao, valor: e.valor }) } } }),
  op({ id: 'alertas.alterar', ferramenta: 'analytics_ligar_alerta', grupo: 'Acompanhamento', titulo: 'Ligar ou desligar alerta', metodo: 'PATCH', caminho: '/sites/{site}/alertas/{alerta_id}', escopo: 'escrita',
    descricao: 'Liga ou desliga um alerta (desligado, ele não é conferido de manhã nem dispara).', entrada: () => z.object({ alerta_id: id('Alerta.'), ativo: z.boolean().describe('true liga, false desliga.') }).strict(),
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'alertas', e.alerta_id) as { property_id: string }, site); return { alerta: await alterar(db, 'alertas', e.alerta_id, { ativo: e.ativo }) } } }),
  op({ id: 'alertas.verificar', ferramenta: 'analytics_verificar_alertas', grupo: 'Acompanhamento', titulo: 'Verificar alertas agora', metodo: 'POST', caminho: '/sites/{site}/alertas/verificar', escopo: 'escrita',
    descricao: 'Confere os alertas do site com os números de ontem (ou do dia pedido) e grava os disparos.', entrada: () => z.object({ dia: z.string().date().optional().describe('Dia (AAAA-MM-DD). Padrão: ontem.') }).strict(),
    executar: async ({ db, site, e }) => verificarDoSite(db, site.id, e.dia) }),
  op({ id: 'anotacoes.listar', ferramenta: 'analytics_listar_anotacoes', grupo: 'Acompanhamento', titulo: 'Anotações', metodo: 'GET', caminho: '/sites/{site}/anotacoes', escopo: 'leitura',
    descricao: 'As anotações dos gráficos (ex.: "lançamos a campanha"). Use para explicar mudanças nos números.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ anotacoes: await listar(db, 'anotacoes', site.id) }) }),
  op({ id: 'anotacoes.criar', ferramenta: 'analytics_criar_anotacao', grupo: 'Acompanhamento', titulo: 'Criar anotação', metodo: 'POST', caminho: '/sites/{site}/anotacoes', escopo: 'escrita',
    descricao: 'Marca um acontecimento num dia (aparece nos gráficos).', entrada: () => z.object({ dia: z.string().date().describe('Dia (AAAA-MM-DD).'), texto: texto(200, 'O que aconteceu.') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ anotacao: await criar(db, ctx, 'anotacoes', { property_id: site.id, dia: e.dia, texto: e.texto }) }) }),
  op({ id: 'anotacoes.apagar', ferramenta: 'analytics_apagar_anotacao', grupo: 'Acompanhamento', titulo: 'Apagar anotação', metodo: 'DELETE', caminho: '/sites/{site}/anotacoes/{anotacao_id}', escopo: 'escrita',
    descricao: 'Apaga uma anotação dos gráficos (ex.: marcada no dia errado).', entrada: () => z.object({ anotacao_id: id('Anotação.') }).strict(),
    executar: async ({ db, site, e }) => { doSite(await ler(db, 'anotacoes', e.anotacao_id) as { property_id: string }, site); return apagar(db, 'anotacoes', e.anotacao_id) } }),
  op({ id: 'acoes.listar', ferramenta: 'analytics_listar_acoes', grupo: 'Acompanhamento', titulo: 'Ações (cliques que viram eventos)', metodo: 'GET', caminho: '/sites/{site}/acoes', escopo: 'leitura',
    descricao: 'As ações do site: cliques num elemento (seletor CSS) que viram um evento com nome, sem código.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ acoes: await listar(db, 'acoes', site.id) }) }),
  op({ id: 'acoes.criar', ferramenta: 'analytics_criar_acao', grupo: 'Acompanhamento', titulo: 'Criar ação', metodo: 'POST', caminho: '/sites/{site}/acoes', escopo: 'escrita',
    descricao: 'Faz cliques num elemento virarem um evento (sem mexer no código do site). Vale para os cliques a partir de agora.',
    entrada: () => z.object({ evento: z.string().regex(/^[A-Za-z0-9_.:\- ]{1,120}$/).describe('Nome do evento, ex.: clicou_assinar.'), seletor: texto(300, 'Seletor CSS do elemento, ex.: button.assinar.'),
      pagina: z.string().max(500).optional().describe('Só nesta página (caminho).') }).strict(),
    executar: async ({ db, ctx, site, e }) => ({ acao: await criar(db, ctx, 'acoes', { property_id: site.id, evento: e.evento, seletor: e.seletor, pagina: e.pagina ?? null }) }) }),
  op({ id: 'metas.listar', ferramenta: 'analytics_listar_metas', grupo: 'Acompanhamento', titulo: 'Metas', metodo: 'GET', caminho: '/sites/{site}/metas', escopo: 'leitura',
    descricao: 'As metas (conversões acompanhadas) do site.', entrada: () => z.object({}).strict(),
    executar: async ({ db, site }) => ({ metas: await db.query('SELECT id, name AS nome, event AS evento, path AS pagina FROM analytics.goals WHERE property_id = $1 ORDER BY created_at', [site.id]) }) }),
  op({ id: 'metas.criar', ferramenta: 'analytics_criar_meta', grupo: 'Acompanhamento', titulo: 'Criar meta', metodo: 'POST', caminho: '/sites/{site}/metas', escopo: 'escrita',
    descricao: 'Cria uma meta, como "Assinatura" = evento assinou ou "Contato" = página /obrigado.',
    entrada: () => z.object({ nome: texto(120, 'Nome, ex.: Assinatura.'), evento: evento('Evento da conversão (para uma página de obrigado: $pageview com pagina).'), pagina: z.string().max(500).optional().describe('Com $pageview: a página.') }).strict(),
    executar: async ({ db, site, e }) => { if (e.evento === '$pageview' && !e.pagina) throw new AnalyticsError('Com $pageview, informe a página da meta.')
      const [g] = await db.query('INSERT INTO analytics.goals (workspace_id, property_id, name, event, path) VALUES ($1, $2, $3, $4, $5) RETURNING id, name AS nome, event AS evento, path AS pagina', [site.workspace_id, site.id, e.nome, e.evento, e.pagina ?? null])
      return { meta: g } } }),
  op({ id: 'metas.apagar', ferramenta: 'analytics_apagar_meta', grupo: 'Acompanhamento', titulo: 'Apagar meta', metodo: 'DELETE', caminho: '/sites/{site}/metas/{meta_id}', escopo: 'escrita',
    descricao: 'Apaga uma meta: ela deixa de aparecer nos relatórios de conversão.', entrada: () => z.object({ meta_id: id('Meta.') }).strict(), impacto: () => 'Apagar esta meta?',
    executar: async ({ db, site, e }) => { const r = await db.query('DELETE FROM analytics.goals WHERE id = $1 AND property_id = $2 RETURNING id', [e.meta_id, site.id]); if (!r.length) throw new AnalyticsError('Meta não encontrada (ou seu perfil só pode visualizar).', 404); return { ok: true } } }),
  op({ id: 'eventos.definir', ferramenta: 'analytics_definir_evento', grupo: 'Acompanhamento', titulo: 'Dar nome a um evento', metodo: 'PUT', caminho: '/sites/{site}/eventos/{evento}', escopo: 'escrita',
    descricao: 'Dá um nome amigável e uma descrição a um evento (ex.: assinou = "Cliente pagou o plano"), para os relatórios e para o assistente entender o que significa.',
    entrada: () => z.object({ evento: evento('Nome técnico do evento.'), nome: z.string().trim().max(120).default('').describe('Nome amigável.'), descricao: z.string().max(1000).default('').describe('O que significa e quando acontece.') }).strict(),
    executar: async ({ db, site, e }) => { await db.query(`INSERT INTO analytics.event_definitions (workspace_id, property_id, event, label, description) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (property_id, event) DO UPDATE SET label = EXCLUDED.label, description = EXCLUDED.description`, [site.workspace_id, site.id, e.evento, e.nome, e.descricao]); return { definido: true, evento: e.evento } } }),

  // ----- explorações
  op({ id: 'exploracoes.sobreposicao', ferramenta: 'analytics_sobreposicao_segmentos', grupo: 'Explorações', titulo: 'Sobreposição de segmentos', metodo: 'POST', caminho: '/sites/{site}/exploracoes/sobreposicao', escopo: 'leitura',
    descricao: 'Quantas pessoas estão em cada combinação de 2 ou 3 segmentos (ex.: celular × comprou × veio do Instagram).',
    entrada: () => z.object({ segmentos: z.array(filtros('Os filtros do segmento.')).min(2).max(3).describe('2 ou 3 segmentos.'), dias: z.number().int().min(1).max(400).default(30).describe('Últimos N dias.') }).strict(),
    executar: async ({ db, site, e }) => { const ate = new Date(); return sobreposicao(db, site.id, e.segmentos.map(paraFiltros), new Date(ate.getTime() - e.dias * 86400000), ate) } }),
  op({ id: 'exploracoes.previsao', ferramenta: 'analytics_previsao_compra', grupo: 'Explorações', titulo: 'Previsão de compra', metodo: 'GET', caminho: '/sites/{site}/exploracoes/previsao', escopo: 'leitura',
    descricao: 'A chance de cada visitante ativo nos últimos 28 dias comprar nos próximos 7, aprendida do mês anterior, com os sinais que pesaram. Usa o evento compra.',
    entrada: () => z.object({}).strict(), executar: async ({ db, site }) => previsaoCompra(db, site.id) }),
]

// ---------------------------------------------------------------- flags e experimentos (pedem a flag pela chave)

async function flagPorChave(db: Db, site: Site, chave: string) {
  const [f] = await db.query<{ id: string }>('SELECT id FROM analytics.flags WHERE property_id = $1 AND key = $2', [site.id, chave])
  if (!f) throw new AnalyticsError(`Flag "${chave}" não encontrada neste site.`, 404)
  return f.id
}
const chaveFlag = () => z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/).describe('Chave da flag, ex.: nova-home.')
const regrasFlag = () => z.array(z.object({ tipo: z.enum(['campo', 'coorte', 'identificado']).describe('Por campo do visitante, por coorte ou por estar identificado.'),
  campo: z.enum(['pais', 'aparelho', 'navegador', 'sistema', 'idioma', 'pagina']).optional().describe('campo: qual.'), op: z.enum(['igual', 'diferente', 'contem']).optional().describe('campo: como comparar.'),
  valor: z.string().max(200).optional().describe('campo: o valor (ex.: BR, mobile, /precos).'), coorte_id: z.string().uuid().optional().describe('coorte: a coorte.'),
  identificado: z.boolean().optional().describe('identificado: true só quem fez login.') }).strict()).max(10).describe('Só para quem (todas valem).')
const paraRegras = (rs: { tipo: string; campo?: string; op?: string; valor?: string; coorte_id?: string; identificado?: boolean }[]) => rs.map(r =>
  r.tipo === 'coorte' ? { tipo: 'coorte', coorte_id: r.coorte_id } : r.tipo === 'identificado' ? { tipo: 'identificado', valor: r.identificado ?? true } : { tipo: 'campo', campo: r.campo, op: r.op ?? 'igual', valor: r.valor ?? '' })

function flagsOps(): Operacao[] {
  return [
    op({ id: 'flags.listar', ferramenta: 'analytics_listar_flags', grupo: 'Flags', titulo: 'Feature flags', metodo: 'GET', caminho: '/sites/{site}/flags', escopo: 'leitura',
      descricao: 'As feature flags do site: chave, ligada ou não, % das pessoas, regras e variantes.', entrada: () => z.object({}).strict(),
      executar: async ({ db, site }) => ({ flags: await listar(db, 'flags', site.id) }) }),
    op({ id: 'flags.criar', ferramenta: 'analytics_criar_flag', grupo: 'Flags', titulo: 'Criar flag', metodo: 'POST', caminho: '/sites/{site}/flags', escopo: 'escrita',
      descricao: 'Cria uma flag (desligada). No site: if (otto.flag("chave")) { … }. Com variantes, vira teste A/B (otto.flag devolve a chave da variante).',
      entrada: () => z.object({ chave: chaveFlag(), nome: z.string().max(120).default('').describe('Descrição curta.'), porcentagem: z.number().int().min(0).max(100).default(100).describe('% das pessoas quando ligada.'),
        regras: regrasFlag().default([]), variantes: z.array(z.object({ chave: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).describe('Chave da variante, ex.: controle.'), peso: z.number().int().min(0).max(100).describe('% (somam 100).') }).strict())
          .min(2).max(6).optional().describe('Variantes do teste A/B (a primeira é o controle).') }).strict(),
      executar: async ({ db, ctx, site, e }) => ({ flag: await criar(db, ctx, 'flags', { property_id: site.id, key: e.chave, name: e.nome, enabled: false, rollout: e.porcentagem, rules: paraRegras(e.regras),
        variants: e.variantes ? e.variantes.map(v => ({ key: v.chave, peso: v.peso })) : null }) }) }),
    op({ id: 'flags.ligar', ferramenta: 'analytics_ligar_flag', grupo: 'Flags', titulo: 'Ligar ou desligar flag', metodo: 'POST', caminho: '/sites/{site}/flags/{chave}/estado', escopo: 'escrita',
      descricao: 'Liga a flag para uma % das pessoas (o sorteio é estável: quem estava dentro continua) ou desliga.',
      entrada: () => z.object({ chave: chaveFlag(), ligada: z.boolean().describe('true liga, false desliga.'), porcentagem: z.number().int().min(0).max(100).optional().describe('% das pessoas (mantém a atual se omitida).') }).strict(),
      impacto: e => e.ligada && (e.porcentagem ?? 100) > 50 ? `Ligar a flag "${e.chave}" para ${e.porcentagem ?? 'a % atual de'} das pessoas do site?` : null,
      executar: async ({ db, site, e }) => ({ flag: await alterar(db, 'flags', await flagPorChave(db, site, e.chave), { enabled: e.ligada, rollout: e.porcentagem }) }) }),
    op({ id: 'flags.alterar', ferramenta: 'analytics_alterar_flag', grupo: 'Flags', titulo: 'Alterar regras ou variantes da flag', metodo: 'PATCH', caminho: '/sites/{site}/flags/{chave}', escopo: 'escrita',
      descricao: 'Troca as regras (para quem vale), as variantes ou o nome da flag.',
      entrada: () => z.object({ chave: chaveFlag(), nome: z.string().max(120).optional().describe('Novo nome.'), regras: regrasFlag().optional(),
        variantes: z.array(z.object({ chave: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).describe('Chave.'), peso: z.number().int().min(0).max(100).describe('%.') }).strict()).min(2).max(6).nullable().optional().describe('Variantes (null tira).') }).strict(),
      impacto: () => 'Mudar para quem a flag vale? Visitantes podem passar a ver (ou deixar de ver) a novidade.',
      executar: async ({ db, site, e }) => ({ flag: await alterar(db, 'flags', await flagPorChave(db, site, e.chave), { name: e.nome, rules: e.regras ? paraRegras(e.regras) : undefined,
        variants: e.variantes === undefined ? undefined : e.variantes === null ? null : e.variantes.map(v => ({ key: v.chave, peso: v.peso })) }) }) }),
    op({ id: 'flags.apagar', ferramenta: 'analytics_apagar_flag', grupo: 'Flags', titulo: 'Apagar flag', metodo: 'DELETE', caminho: '/sites/{site}/flags/{chave}', escopo: 'escrita',
      descricao: 'Apaga a flag: o site passa a receber false.', entrada: () => z.object({ chave: chaveFlag() }).strict(),
      impacto: e => `Apagar a flag "${e.chave}"? O site passa a receber false para ela.`,
      executar: async ({ db, site, e }) => apagar(db, 'flags', await flagPorChave(db, site, e.chave)) }),
  ]
}

function experimentosOps(): Operacao[] {
  const meu = async (db: Db, site: Site, idx: string) => doSite(await ler(db, 'experimentos', idx) as { property_id: string; flag_id: string; status: string }, site)
  return [
    op({ id: 'experimentos.listar', ferramenta: 'analytics_listar_experimentos', grupo: 'Experimentos', titulo: 'Experimentos', metodo: 'GET', caminho: '/sites/{site}/experimentos', escopo: 'leitura',
      descricao: 'Os testes A/B do site: hipótese, objetivo, situação e datas.', entrada: () => z.object({}).strict(),
      executar: async ({ db, site }) => ({ experimentos: await listar(db, 'experimentos', site.id) }) }),
    op({ id: 'experimentos.criar', ferramenta: 'analytics_criar_experimento', grupo: 'Experimentos', titulo: 'Criar experimento', metodo: 'POST', caminho: '/sites/{site}/experimentos', escopo: 'escrita',
      descricao: 'Cria um teste A/B sobre uma flag com variantes (crie a flag antes com analytics_criar_flag) e um evento objetivo.',
      entrada: () => z.object({ nome: texto(120, 'Nome, ex.: Home nova.'), flag: chaveFlag(), objetivo: evento('Evento que conta como sucesso, ex.: compra.'), hipotese: z.string().max(2000).default('').describe('O que se espera.') }).strict(),
      executar: async ({ db, ctx, site, e }) => ({ experimento: await criar(db, ctx, 'experimentos', { property_id: site.id, name: e.nome, flag_id: await flagPorChave(db, site, e.flag), goal_event: e.objetivo, hypothesis: e.hipotese }) }) }),
    op({ id: 'experimentos.comecar', ferramenta: 'analytics_comecar_experimento', grupo: 'Experimentos', titulo: 'Começar experimento', metodo: 'POST', caminho: '/sites/{site}/experimentos/{experimento_id}/comecar', escopo: 'escrita',
      descricao: 'Liga a flag e começa a contar quem vê cada variante e quem converte.', entrada: () => z.object({ experimento_id: id('Experimento.') }).strict(),
      impacto: () => 'Começar o experimento? A flag é ligada e os visitantes passam a ver as variantes.',
      executar: async ({ db, site, e }) => { const x = await meu(db, site, e.experimento_id); await alterar(db, 'flags', x.flag_id, { enabled: true })
        return { experimento: await alterar(db, 'experimentos', e.experimento_id, { status: 'rodando', started_at: new Date().toISOString() }) } } }),
    op({ id: 'experimentos.encerrar', ferramenta: 'analytics_encerrar_experimento', grupo: 'Experimentos', titulo: 'Encerrar experimento', metodo: 'POST', caminho: '/sites/{site}/experimentos/{experimento_id}/encerrar', escopo: 'escrita',
      descricao: 'Encerra o experimento (para de contar) e, se informada, registra a variante vencedora.',
      entrada: () => z.object({ experimento_id: id('Experimento.'), vencedora: z.string().max(32).optional().describe('Chave da variante vencedora.') }).strict(),
      impacto: () => 'Encerrar o experimento? Ele para de contar resultados.',
      executar: async ({ db, site, e }) => { await meu(db, site, e.experimento_id); return { experimento: await alterar(db, 'experimentos', e.experimento_id, { status: 'encerrado', ended_at: new Date().toISOString(), winner: e.vencedora ?? null }) } } }),
    op({ id: 'experimentos.resultado', ferramenta: 'analytics_resultado_experimento', grupo: 'Experimentos', titulo: 'Resultado do experimento', metodo: 'GET', caminho: '/sites/{site}/experimentos/{experimento_id}/resultado', escopo: 'leitura',
      descricao: 'Por variante: quem viu, quem converteu, conversão, chance de ser melhor que o controle e valor-p; e se a diferença já é significativa (95%, 30+ por variante).',
      entrada: () => z.object({ experimento_id: id('Experimento.') }).strict(),
      executar: async ({ db, site, e }) => { await meu(db, site, e.experimento_id); return resultadoExperimento(db, e.experimento_id) } }),
  ]
}

export const operacaoPorId = new Map(OPERACOES.map(o => [o.id, o]))
