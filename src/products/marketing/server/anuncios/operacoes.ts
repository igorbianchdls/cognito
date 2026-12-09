// Ferramentas anuncios_ do conector (e rotas da API v1 do CRM): ver campanhas e resultados, criar campanha e ativar,
// pausar ou mudar orçamento. Tudo que gasta tem duas etapas no próprio servidor: sem "confirmar" volta a prévia (com o
// gasto máximo) e uma chave; só com confirmar: true e a mesma chave executa. Toda campanha nasce pausada.
import { z } from 'zod'
import { InboxError } from '@/products/crm/server/core/db'
import type { OperacaoCrm } from '@/products/crm/server/api/operacoes'
import { MarketingError } from '../http'
import { alterarCampanha, criarCampanha, estado, listarCampanhas } from './core'
import { MetaAdsError } from './meta'
import { listarCriativos } from './midia'
import { resultados, salvarRegra } from './otimizacao'

type Exec = Parameters<OperacaoCrm['executar']>[0]
const ponte = (fn: (x: Exec) => Promise<unknown>) => async (x: Exec) => {
  try { return await fn(x) } catch (e) {
    if (e instanceof MarketingError || e instanceof MetaAdsError) throw new InboxError(e.status === 403 ? 'FORBIDDEN' : e.code, e.message, e.status)
    throw e
  }
}
const d = (x: Exec) => ({ db: x.d.db, send: x.d.send })
const DUAS_ETAPAS = ' Duas etapas: chame sem confirmar para receber a prévia (com o gasto máximo) e a chave; mostre a prévia à pessoa e, só se ela aceitar, chame de novo com os MESMOS dados, confirmar: true e a chave.'
const confirmacao = { confirmar: z.boolean().optional().describe('true só depois que a pessoa viu a prévia e aceitou.'), chave: z.string().max(100).optional().describe('A chave que veio na prévia.') }
const op = (o: Omit<OperacaoCrm, 'executar'> & { executar: (x: Exec) => Promise<unknown> }): OperacaoCrm => ({ ...o, executar: ponte(o.executar) })

export const OPERACOES_ANUNCIOS: OperacaoCrm[] = [
  op({ id: 'anuncios.resumo', ferramenta: 'anuncios_resumo', grupo: 'Anúncios', titulo: 'Anúncios: conexão e campanhas', metodo: 'GET', caminho: '/anuncios', escopo: 'leitura',
    descricao: 'Conexão com a Meta (modo simulado enquanto a Meta não libera o app), limite de gasto por dia e as campanhas com os números do período. Gasto, orçamento, CPL e ROAS só aparecem para dono e administrador.',
    entrada: () => z.object({ dias: z.number().int().refine(n => [7, 14, 30, 90].includes(n)).default(30).describe('Período: 7, 14, 30 ou 90 dias.') }).strict(),
    executar: async x => {
      const e = await estado(x.p, d(x))
      const l = e.conexao?.status === 'conectado' ? await listarCampanhas(x.p, { dias: Number(x.e.dias) }, d(x)) : null
      return { modo: e.modo, aguardando_meta: e.aguardando_meta, conectado: e.conexao?.status === 'conectado', conta: e.conexao?.conta?.nome, pagina: e.conexao?.pagina?.nome, limite_diario: e.limite_diario,
        campanhas: l?.campanhas ?? [], totais: l?.totais, link: `${x.origem}/marketing/anuncios/campanhas` }
    } }),

  op({ id: 'anuncios.resultados', ferramenta: 'anuncios_resultados', grupo: 'Anúncios', titulo: 'Resultados dos anúncios', metodo: 'GET', caminho: '/anuncios/resultados', escopo: 'leitura',
    descricao: 'Alcance, cliques, leads, compras, e o caminho do lead até a venda no ERP no período; custos (gasto, CPL, ROAS) só para dono e administrador.',
    entrada: () => z.object({ dias: z.number().int().refine(n => [7, 14, 30, 90].includes(n)).default(30).describe('Período: 7, 14, 30 ou 90 dias.') }).strict(),
    executar: async x => ({ ...(await resultados(x.p, { dias: Number(x.e.dias) }, d(x))), link: `${x.origem}/marketing/anuncios/resultados` }) }),

  op({ id: 'anuncios.criativos', ferramenta: 'anuncios_listar_criativos', grupo: 'Anúncios', titulo: 'Criativos', metodo: 'GET', caminho: '/anuncios/criativos', escopo: 'leitura',
    descricao: 'Os criativos (imagem ou vídeo com texto, título, link e botão) prontos para usar numa campanha, com o desempenho.', entrada: () => z.object({}).strict(),
    executar: async x => { const r = await listarCriativos(x.p, d(x)); return { criativos: r.criativos.map(c => ({ id: c.id, nome: c.nome, tipo: c.tipo, texto: c.texto, titulo: c.titulo, link: c.link, botao: c.cta })), link: `${x.origem}/marketing/anuncios/criativos` } } }),

  op({ id: 'anuncios.criar', ferramenta: 'anuncios_criar_campanha', grupo: 'Anúncios', titulo: 'Criar campanha', metodo: 'POST', caminho: '/anuncios/campanhas', escopo: 'escrita', externo: true,
    descricao: 'Cria uma campanha no Facebook/Instagram (só dono ou administrador, dentro do limite de gasto da empresa). Nasce PAUSADA: para rodar, use anuncios_alterar_campanha com acao ativar.' + DUAS_ETAPAS,
    entrada: () => z.object({
      nome: z.string().trim().min(1).max(200).describe('Nome da campanha.'),
      objetivo: z.enum(['leads', 'trafego', 'vendas', 'reconhecimento', 'engajamento', 'mensagens']).describe('leads (formulário), trafego (cliques no site), vendas, reconhecimento (alcance), engajamento ou mensagens (WhatsApp).'),
      orcamento_diario: z.number().min(6).max(100000).describe('Reais por dia (mínimo R$ 6).'),
      inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Começa em (AAAA-MM-DD, hoje ou depois).'),
      fim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('Termina em (opcional).'),
      criativo_id: z.string().uuid().describe('Criativo, de anuncios_listar_criativos.'),
      formulario_id: z.string().max(100).nullable().optional().describe('Formulário de lead da Meta (obrigatório no objetivo leads).'),
      publico: z.object({ idade_min: z.number().int().min(18).max(65).default(18), idade_max: z.number().int().min(18).max(65).default(65), generos: z.enum(['todos', 'mulheres', 'homens']).default('todos'),
        cidades: z.array(z.object({ key: z.string().max(40), nome: z.string().max(120) })).max(50).default([]), estados: z.array(z.object({ key: z.string().max(40), nome: z.string().max(120) })).max(27).default([]) })
        .partial().optional().describe('Para quem (vazio = Brasil, 18 a 65, todos).'),
      ...confirmacao,
    }).strict(),
    executar: x => criarCampanha(x.p, { ...x.e, posicionamentos: { automatico: true } }, d(x)) }),

  op({ id: 'anuncios.alterar', ferramenta: 'anuncios_alterar_campanha', grupo: 'Anúncios', titulo: 'Ativar, pausar ou mudar orçamento', metodo: 'POST', caminho: '/anuncios/campanhas/{id}', escopo: 'escrita', externo: true,
    descricao: 'pausar: direto (quem edita pode; pausar nunca gasta). ativar e orcamento: só dono ou administrador, dentro do limite da empresa.' + DUAS_ETAPAS,
    entrada: () => z.object({ id: z.string().uuid().describe('Campanha, de anuncios_resumo.'), acao: z.enum(['pausar', 'ativar', 'orcamento']).describe('O que fazer.'),
      orcamento_diario: z.number().min(6).max(100000).optional().describe('Novo orçamento por dia (acao orcamento).'), ...confirmacao }).strict(),
    executar: x => { const { id, ...resto } = x.e as { id: string } & Record<string, unknown>; return alterarCampanha(x.p, id, resto, d(x)) } }),

  op({ id: 'anuncios.regra', ferramenta: 'anuncios_criar_regra', grupo: 'Anúncios', titulo: 'Regra automática', metodo: 'POST', caminho: '/anuncios/regras', escopo: 'escrita',
    descricao: 'Cria uma regra que pausa ou avisa quando a campanha passa de um limite (ex.: custo por lead acima de R$ 20 nos últimos 3 dias). Regras só pausam: nunca ativam nem aumentam gasto. Só dono ou administrador.',
    entrada: () => z.object({ nome: z.string().trim().min(1).max(120).describe('Nome da regra.'), campanha_id: z.string().uuid().nullable().optional().describe('Uma campanha; omita para todas as ativas.'),
      metrica: z.enum(['cpl', 'gasto', 'ctr', 'roas', 'cpc']).describe('cpl (custo por lead), gasto, ctr (% de cliques), roas (retorno) ou cpc (custo por clique).'),
      operador: z.enum(['maior', 'menor']).describe('maior ou menor que o valor.'), valor: z.number().min(0).describe('Reais; para ctr, em %; para roas, em vezes.'),
      janela_dias: z.number().int().min(1).max(30).default(3).describe('Olhar os últimos N dias.'), acao: z.enum(['pausar', 'avisar']).describe('pausar a campanha ou só avisar.') }).strict(),
    impacto: e => `Regra "${String(e.nome)}": ${e.acao === 'pausar' ? 'pausar' : 'avisar'} se ${String(e.metrica)} ${e.operador === 'maior' ? '>' : '<'} ${String(e.valor)} nos últimos ${String(e.janela_dias ?? 3)} dia(s).`,
    executar: x => salvarRegra(x.p, x.e, d(x)) }),
]
