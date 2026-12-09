// Operações do CRM de funis, negócios e atividades. Formato e ajudantes em ../api/operacao.ts; a lista completa em ../api/operacoes.ts.
import { z } from 'zod'
import { empresaPorNomeOuId } from '../contatos/operacoes'
import { camposLegiveis } from '../../shared/campos'
import { InboxError, type Query } from '../core/db'
import { type OperacaoCrm, op, uuid, limite, pagina, dia, quando, pessoa, campos, TIPOS_ATIVIDADE, comoPessoa, escrevendo, naoAchou, invalido, num, semVazios, quem, montarUpdate, definicoes, camposConferidos, linkNegocio, precisaContato } from '../api/operacao'

// ---------------------------------------------------------------- funis e negócios

type FunilLinha = { id: string; name: string; position: number; assign_mode: string; assign_team_id: string | null; team: string | null; rot_days: number }
type EtapaLinha = { id: string; pipeline_id: string; name: string; kind: string; position: number; probability: number | null; n: number; valor: string | null }
async function funis(q: Query, ws: string) {
  const fs = await q<FunilLinha>(`SELECT p.id, p.name, p.position, p.assign_mode, p.assign_team_id, t.name AS team, p.rot_days FROM crm.pipelines p LEFT JOIN crm.teams t ON t.id = p.assign_team_id
    WHERE p.workspace_id = $1 ORDER BY p.position, p.created_at`, [ws])
  const es = await q<EtapaLinha>(`SELECT s.id, s.pipeline_id, s.name, s.kind::text, s.position, s.probability,
      (SELECT count(*) FROM crm.deals d WHERE d.stage_id = s.id)::int AS n, (SELECT sum(value) FROM crm.deals d WHERE d.stage_id = s.id)::text AS valor
    FROM crm.pipeline_stages s WHERE s.workspace_id = $1 ORDER BY s.position`, [ws])
  return fs.map(f => semVazios({ id: f.id, nome: f.name, distribuicao: f.assign_mode, time_id: f.assign_team_id, time: f.team, dias_parado: f.rot_days,
    etapas: es.filter(e => e.pipeline_id === f.id).map(e => semVazios({ id: e.id, nome: e.name, tipo: e.kind, probabilidade: e.probability ?? (e.kind === 'aberto' ? undefined : e.kind === 'ganho' ? 100 : 0), negocios: e.n, valor: num(e.valor) ?? 0 })) }))
}
const etapaEntrada = () => z.object({ id: uuid('Etapa existente (omita para criar).').optional(), nome: z.string().trim().min(1).max(60).describe('Nome.'),
  tipo: z.enum(['aberto', 'ganho', 'perdido']).default('aberto').describe('aberto, ganho ou perdido.'), probabilidade: z.number().int().min(0).max(100).nullable().optional().describe('Chance de fechar (%), para a previsão.') }).strict()

type NegocioLinha = { id: string; title: string; value: string | null; expected_close: string | null; owner: string | null; stage_id: string; stage: string; kind: string; probability: number | null
  pipeline_id: string; pipeline: string; contact_id: string | null; contact: string | null; company_id: string | null; company: string | null; source: string | null
  closed_at: string | null; lost_reason: string | null; created_at: string; updated_at: string; erp_venda_id: string | null; erp_tipo: string | null
  position: number; next_at: string | null; next_title: string | null; next_kind: string | null; last_activity: string; rot_days: number }
const NEGOCIO_SQL = `SELECT d.id, d.title, d.value::text, d.expected_close, d.owner, d.stage_id, s.name AS stage, s.kind::text, s.probability, d.pipeline_id, p.name AS pipeline,
    d.contact_id, k.name AS contact, d.company_id, co.name AS company, d.source, d.closed_at, d.lost_reason, d.created_at, d.updated_at, d.erp_venda_id::text, d.erp_tipo,
    d.position, nx.due_at AS next_at, nx.title AS next_title, nx.kind AS next_kind, p.rot_days,
    greatest(d.updated_at, (SELECT max(coalesce(t.done_at, t.created_at)) FROM crm.tasks t WHERE t.deal_id = d.id)) AS last_activity
  FROM crm.deals d LEFT JOIN LATERAL (SELECT t.due_at, t.title, t.kind FROM crm.tasks t WHERE t.deal_id = d.id AND t.done_at IS NULL ORDER BY t.due_at NULLS LAST, t.created_at LIMIT 1) nx ON true JOIN crm.pipeline_stages s ON s.id = d.stage_id JOIN crm.pipelines p ON p.id = d.pipeline_id
  LEFT JOIN crm.contacts k ON k.id = d.contact_id LEFT JOIN crm.companies co ON co.id = d.company_id`
const negocioResumo = (r: NegocioLinha, o: string) => semVazios({
  id: r.id, titulo: r.title, funil: r.pipeline, funil_id: r.pipeline_id, etapa: r.stage, etapa_id: r.stage_id, situacao: r.kind, valor: num(r.value),
  probabilidade: r.probability ?? undefined, previsao: r.expected_close, contato: r.contact, contato_id: r.contact_id, empresa: r.company, empresa_id: r.company_id,
  responsavel_id: r.owner, origem: r.source, motivo_perda: r.lost_reason, fechado_em: r.closed_at, criado_em: r.created_at, atualizado_em: r.updated_at,
  erp: r.erp_venda_id ? { tipo: r.erp_tipo, id: Number(r.erp_venda_id) } : undefined, posicao: r.position,
  proxima_atividade: r.next_title ? semVazios({ titulo: r.next_title, tipo: r.next_kind, quando: r.next_at, atrasada: r.next_at && new Date(r.next_at) < new Date() ? true : undefined }) : undefined,
  ultima_atividade_em: r.last_activity, parado_ha_dias: r.kind === 'aberto' ? paradoHa(r) : undefined, link: linkNegocio(o, r.id),
})
const paradoHa = (r: Pick<NegocioLinha, 'last_activity' | 'rot_days'>) => { const d = Math.floor((Date.now() - new Date(r.last_activity).getTime()) / 86400_000); return d >= r.rot_days ? d : undefined }
const PARADO_SQL = `greatest(d.updated_at, (SELECT max(coalesce(t.done_at, t.created_at)) FROM crm.tasks t WHERE t.deal_id = d.id)) < now() - make_interval(days => p.rot_days)`
async function acharFunilEtapa(q: Query, ws: string, funil: string | undefined, etapa: string | undefined, atualFunil?: string) {
  let pipelineId = atualFunil
  if (funil || !pipelineId) {
    const porId = funil && /^[0-9a-f-]{36}$/i.test(funil)
    const [p] = await q<{ id: string }>(`SELECT id FROM crm.pipelines WHERE workspace_id = $1 ${funil ? (porId ? 'AND id = $2' : 'AND lower(name) = lower($2)') : ''} ORDER BY position, created_at LIMIT 1`, funil ? [ws, funil] : [ws])
    if (!p) throw new InboxError('NOT_FOUND', funil ? `Funil "${funil}" não existe. Veja crm_listar_funis.` : 'Nenhum funil criado. Crie com crm_criar_funil ou em CRM → Negócios.', 404)
    pipelineId = p.id
  }
  let stageId: string | undefined
  if (etapa || !atualFunil || (funil && pipelineId !== atualFunil)) {
    const porId = etapa && /^[0-9a-f-]{36}$/i.test(etapa)
    const [s] = await q<{ id: string; kind: string }>(`SELECT id, kind::text FROM crm.pipeline_stages WHERE pipeline_id = $1 ${etapa ? (porId ? 'AND id = $2' : 'AND lower(name) = lower($2)') : ''} ORDER BY position LIMIT 1`, etapa ? [pipelineId, etapa] : [pipelineId])
    if (!s) throw new InboxError('NOT_FOUND', `Etapa "${etapa ?? ''}" não existe neste funil. Veja crm_listar_funis.`, 404)
    stageId = s.id
  }
  return { pipelineId: pipelineId!, stageId }
}
const itemEntrada = () => z.object({ nome: z.string().trim().min(1).max(200).describe('Produto ou serviço.'), quantidade: z.number().positive().max(1e9).default(1).describe('Quantidade.'),
  valor_unitario: z.number().min(0).max(1e12).describe('Preço unitário em reais.'), desconto_percentual: z.number().min(0).max(100).default(0).describe('Desconto (%).'),
  produto_erp_id: z.number().int().positive().optional().describe('Produto do ERP (para gerar orçamento/venda no ERP).'), servico_erp_id: z.number().int().positive().optional().describe('Serviço do ERP.') }).strict()
async function gravarItens(q: Query, ws: string, negocio: string, itens: z.infer<ReturnType<typeof itemEntrada>>[]) {
  await q('DELETE FROM crm.deal_items WHERE deal_id = $1', [negocio])
  for (const [i, it] of itens.entries()) {
    if (it.produto_erp_id && it.servico_erp_id) throw invalido('Cada item é um produto OU um serviço do ERP.')
    await q(`INSERT INTO crm.deal_items (workspace_id, deal_id, name, quantity, unit_price, discount, erp_produto_id, erp_servico_id, position) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [ws, negocio, it.nome, it.quantidade, it.valor_unitario, it.desconto_percentual, it.produto_erp_id ?? null, it.servico_erp_id ?? null, i])
  }
}
const entradaNegocio = () => ({
  titulo: z.string().trim().min(1).max(160).describe('Título.'), funil: z.string().max(80).describe('Funil (nome ou id; padrão: o primeiro).'),
  etapa: z.string().max(60).describe('Etapa (nome ou id, ex.: "Proposta", "Ganho"); ganho/perdido fecha o negócio.'),
  valor: z.number().min(0).max(1e12).nullable().describe('Valor em reais (com produtos, é a soma dos itens).'), contato_id: uuid('Contato.').nullable(), empresa_id: uuid('Empresa.').nullable(),
  previsao: dia('Previsão de fechamento').nullable(), responsavel: pessoa('Responsável: "eu", "ninguem" (no funil com rodízio, o próximo do time) ou o id da pessoa.'),
  anotacoes: z.string().max(4000).nullable().describe('Anotações.'), origem: z.string().max(120).nullable().describe('Origem do negócio.'), campos: campos(),
})

export const OPERACOES_NEGOCIOS: OperacaoCrm[] = [
  op({ id: 'funis.listar', ferramenta: 'crm_listar_funis', grupo: 'Negócios', titulo: 'Funis e etapas', metodo: 'GET', caminho: '/funis', escopo: 'leitura',
    descricao: 'Os funis de vendas com as etapas (tipo, probabilidade, quantos negócios e valor em cada uma) e a distribuição de negócios (manual ou rodízio do time).',
    entrada: () => z.object({}).strict(), executar: x => comoPessoa(x, async q => ({ funis: await funis(q, x.p.orgId), link: `${x.origem}/crm/negocios` })) }),

  op({ id: 'funis.criar', ferramenta: 'crm_criar_funil', grupo: 'Negócios', titulo: 'Criar funil', metodo: 'POST', caminho: '/funis', escopo: 'escrita',
    descricao: 'Cria um funil com as etapas (padrão: Novo, Qualificado, Proposta, Negociação, Ganho, Perdido).',
    entrada: () => z.object({ nome: z.string().trim().min(1).max(80).describe('Nome.'), etapas: z.array(etapaEntrada()).min(2).max(20).optional().describe('Etapas em ordem.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const etapas = x.e.etapas ?? [{ nome: 'Novo', tipo: 'aberto', probabilidade: 10 }, { nome: 'Qualificado', tipo: 'aberto', probabilidade: 25 }, { nome: 'Proposta', tipo: 'aberto', probabilidade: 50 },
        { nome: 'Negociação', tipo: 'aberto', probabilidade: 75 }, { nome: 'Ganho', tipo: 'ganho', probabilidade: 100 }, { nome: 'Perdido', tipo: 'perdido', probabilidade: 0 }]
      const [p] = await q<{ id: string }>('INSERT INTO crm.pipelines (workspace_id, name, position) VALUES ($1, $2, (SELECT count(*) FROM crm.pipelines WHERE workspace_id = $1)) RETURNING id', [x.p.orgId, x.e.nome])
      for (const [i, s] of etapas.entries()) await q('INSERT INTO crm.pipeline_stages (workspace_id, pipeline_id, name, kind, position, probability) VALUES ($1, $2, $3, $4::crm.stage_kind, $5, $6)',
        [x.p.orgId, p.id, s.nome, s.tipo ?? 'aberto', i, s.probabilidade ?? null])
      return { funil_id: p.id, link: `${x.origem}/crm/negocios` }
    }) }),

  op({ id: 'funis.alterar', ferramenta: 'crm_alterar_funil', grupo: 'Negócios', titulo: 'Alterar funil', metodo: 'PATCH', caminho: '/funis/{id}', escopo: 'escrita',
    descricao: 'Renomeia o funil, liga o rodízio (negócio novo sem responsável vai para a próxima pessoa disponível do time) e/ou troca a lista de etapas (as que saírem precisam estar vazias).',
    entrada: () => z.object({ id: uuid('Funil.'), nome: z.string().trim().min(1).max(80).optional().describe('Nome.'), distribuicao: z.enum(['manual', 'rodizio']).optional().describe('Como os negócios novos ganham responsável.'),
      time_id: uuid('Time do rodízio (de CRM → Configurações → Times).').nullable().optional(), dias_parado: z.number().int().min(1).max(365).optional().describe('Depois de quantos dias sem atividade o negócio aparece como parado.'), etapas: z.array(etapaEntrada()).min(2).max(20).optional().describe('A lista completa de etapas, em ordem.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId
      const [f] = await q<{ id: string }>('SELECT id FROM crm.pipelines WHERE id = $1 AND workspace_id = $2', [x.e.id, ws])
      if (!f) throw naoAchou('Funil')
      if (x.e.distribuicao === 'rodizio' && x.e.time_id === undefined) {
        const [t] = await q<{ assign_team_id: string | null }>('SELECT assign_team_id FROM crm.pipelines WHERE id = $1', [f.id])
        if (!t.assign_team_id) throw invalido('Para o rodízio, informe o time (time_id).')
      }
      if (x.e.time_id) { const [t] = await q('SELECT 1 FROM crm.teams WHERE id = $1 AND workspace_id = $2', [x.e.time_id, ws]); if (!t) throw naoAchou('Time') }
      const { sets, vals } = montarUpdate([['name', x.e.nome], ['assign_mode', x.e.distribuicao], ['assign_team_id', x.e.time_id], ['rot_days', x.e.dias_parado]])
      if (sets.length) await q(`UPDATE crm.pipelines SET ${sets.join(', ')} WHERE id = $1`, [f.id, ...vals])
      if (x.e.etapas) {
        const atuais = await q<{ id: string; n: number; name: string }>('SELECT s.id, s.name, (SELECT count(*) FROM crm.deals d WHERE d.stage_id = s.id)::int AS n FROM crm.pipeline_stages s WHERE s.pipeline_id = $1', [f.id])
        const ficam = new Set(x.e.etapas.map(s => s.id).filter(Boolean))
        const saem = atuais.filter(s => !ficam.has(s.id))
        const cheia = saem.find(s => s.n > 0)
        if (cheia) throw new InboxError('NOT_EMPTY', `A etapa "${cheia.name}" tem ${cheia.n} negócio(s). Mova-os antes de tirar a etapa.`, 409)
        for (const s of saem) await q('DELETE FROM crm.pipeline_stages WHERE id = $1', [s.id])
        for (const [i, s] of x.e.etapas.entries()) {
          if (s.id && atuais.some(a => a.id === s.id)) await q('UPDATE crm.pipeline_stages SET name = $2, kind = $3::crm.stage_kind, position = $4, probability = $5 WHERE id = $1', [s.id, s.nome, s.tipo, i, s.probabilidade ?? null])
          else await q('INSERT INTO crm.pipeline_stages (workspace_id, pipeline_id, name, kind, position, probability) VALUES ($1, $2, $3, $4::crm.stage_kind, $5, $6)', [ws, f.id, s.nome, s.tipo, i, s.probabilidade ?? null])
        }
      }
      return { funil: (await funis(q, ws)).find(p => p.id === f.id) }
    }) }),

  op({ id: 'negocios.listar', ferramenta: 'crm_listar_negocios', grupo: 'Negócios', titulo: 'Listar negócios', metodo: 'GET', caminho: '/negocios', escopo: 'leitura',
    descricao: 'Negócios com etapa, valor, probabilidade, previsão, contato, empresa e responsável. Filtre por funil, etapa, situação, contato, empresa, responsável, previsão ou busca.',
    entrada: () => z.object({ funil: z.string().max(80).optional().describe('Funil (nome ou id).'), etapa: z.string().max(60).optional().describe('Etapa (nome ou id).'),
      situacao: z.enum(['aberto', 'ganho', 'perdido', 'todos']).default('aberto').describe('Tipo da etapa.'), contato_id: uuid('Só deste contato.').optional(), empresa_id: uuid('Só desta empresa.').optional(),
      responsavel: pessoa().optional(), previsao_de: dia('Previsão a partir de').optional(), previsao_ate: dia('Previsão até').optional(), busca: z.string().max(80).optional().describe('Parte do título, contato ou empresa.'), parados: z.boolean().optional().describe('Só os abertos sem atividade há mais dias que o limite do funil.'),
      sem_proxima_atividade: z.boolean().optional().describe('Só os abertos sem nenhuma atividade agendada.'),
      ordenar: z.enum(['atualizados', 'valor', 'previsao', 'criados', 'posicao']).default('atualizados').describe('Ordem.'), limite: limite(1000, 100), pagina: pagina() }).strict(),
    executar: x => comoPessoa(x, async q => {
      const e = x.e, where = ['d.workspace_id = $1'], params: unknown[] = [x.p.orgId]
      const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)) }
      if (e.funil) add(/^[0-9a-f-]{36}$/i.test(e.funil) ? 'd.pipeline_id = ?::uuid' : 'lower(p.name) = lower(?)', e.funil)
      if (e.etapa) add(/^[0-9a-f-]{36}$/i.test(e.etapa) ? 'd.stage_id = ?::uuid' : 'lower(s.name) = lower(?)', e.etapa)
      if (e.situacao !== 'todos') add('s.kind::text = ?', e.situacao)
      if (e.contato_id) add('d.contact_id = ?', e.contato_id)
      if (e.empresa_id) add('d.company_id = ?', e.empresa_id)
      if (e.responsavel) { const r = quem(x.p, e.responsavel); if (r === null) where.push('d.owner IS NULL'); else add('d.owner = ?', r) }
      if (e.previsao_de) add('d.expected_close >= ?::date', e.previsao_de)
      if (e.previsao_ate) add('d.expected_close <= ?::date', e.previsao_ate)
      if (e.busca) add('(d.title ILIKE ? OR k.name ILIKE ? OR co.name ILIKE ?)', `%${e.busca}%`)
      if (e.parados) where.push(`s.kind = 'aberto' AND ${PARADO_SQL}`)
      if (e.sem_proxima_atividade) where.push(`s.kind = 'aberto' AND NOT EXISTS (SELECT 1 FROM crm.tasks t WHERE t.deal_id = d.id AND t.done_at IS NULL)`)
      const filtro = where.join(' AND ')
      const [t] = await q<{ total: number; valor: string | null; ponderado: string | null }>(`SELECT count(*)::int AS total, sum(d.value)::text AS valor, sum(d.value * coalesce(s.probability, 50) / 100.0)::text AS ponderado
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id JOIN crm.pipelines p ON p.id = d.pipeline_id LEFT JOIN crm.contacts k ON k.id = d.contact_id LEFT JOIN crm.companies co ON co.id = d.company_id WHERE ${filtro}`, params)
      const ordem = { atualizados: 'd.updated_at DESC', valor: 'd.value DESC NULLS LAST', previsao: 'd.expected_close NULLS LAST', criados: 'd.created_at DESC', posicao: 'd.position' }[e.ordenar]
      const rows = await q<NegocioLinha>(`${NEGOCIO_SQL} WHERE ${filtro} ORDER BY ${ordem}, d.id LIMIT ${e.limite} OFFSET ${(e.pagina - 1) * e.limite}`, params)
      return { negocios: rows.map(r => negocioResumo(r, x.origem)), total: t.total, valor_total: Number(t.valor ?? 0), valor_ponderado: Math.round(Number(t.ponderado ?? 0) * 100) / 100,
        pagina: e.pagina, tem_mais: e.pagina * e.limite < t.total, link: `${x.origem}/crm/negocios` }
    }) }),

  op({ id: 'negocios.ler', ferramenta: 'crm_ler_negocio', grupo: 'Negócios', titulo: 'Ler negócio', metodo: 'GET', caminho: '/negocios/{id}', escopo: 'leitura',
    descricao: 'O negócio com produtos, histórico de etapas (quem moveu e quando), atividades, campos personalizados, contato, empresa e o documento gerado no ERP.',
    entrada: () => z.object({ id: uuid('Negócio, de crm_listar_negocios.') }).strict(),
    executar: x => comoPessoa(x, async q => {
      const [d] = await q<NegocioLinha & { notes: string | null; fields: Record<string, unknown> }>(`SELECT * FROM (${NEGOCIO_SQL.replace('d.source,', 'd.source, d.notes, d.fields,')} WHERE d.id = $1 AND d.workspace_id = $2) z`, [x.e.id, x.p.orgId])
      if (!d) throw naoAchou('Negócio')
      const defs = await definicoes(q, x.p.orgId, 'negocio')
      const itens = await q<{ id: string; name: string; quantity: string; unit_price: string; discount: string; erp_produto_id: string | null; erp_servico_id: string | null }>(
        'SELECT id, name, quantity::text, unit_price::text, discount::text, erp_produto_id::text, erp_servico_id::text FROM crm.deal_items WHERE deal_id = $1 ORDER BY position', [d.id])
      const hist = await q<{ at: string; by: string | null; de: string | null; para: string }>(`SELECT e.at, e.by, sf.name AS de, st.name AS para FROM crm.deal_events e
        JOIN crm.pipeline_stages st ON st.id = e.to_stage LEFT JOIN crm.pipeline_stages sf ON sf.id = e.from_stage WHERE e.deal_id = $1 ORDER BY e.at`, [d.id])
      const ativ = await q<{ id: string; kind: string; title: string; due_at: string | null; done_at: string | null; assignee: string | null; outcome: string | null }>(
        'SELECT id, kind, title, due_at, done_at, assignee, outcome FROM crm.tasks WHERE deal_id = $1 ORDER BY coalesce(due_at, created_at) DESC LIMIT 100', [d.id])
      return { ...negocioResumo(d, x.origem), anotacoes: d.notes ?? undefined, campos: camposLegiveis(defs, d.fields), campos_chaves: d.fields,
        itens: itens.map(i => semVazios({ id: i.id, nome: i.name, quantidade: Number(i.quantity), valor_unitario: Number(i.unit_price), desconto_percentual: Number(i.discount),
          total: Math.round(Number(i.quantity) * Number(i.unit_price) * (1 - Number(i.discount) / 100) * 100) / 100, produto_erp_id: num(i.erp_produto_id), servico_erp_id: num(i.erp_servico_id) })),
        historico: hist.map(h => semVazios({ em: h.at, de: h.de, para: h.para, por_id: h.by })),
        atividades: ativ.map(a => semVazios({ id: a.id, tipo: a.kind, titulo: a.title, quando: a.due_at, concluida_em: a.done_at, responsavel_id: a.assignee, resultado: a.outcome })) }
    }) }),

  op({ id: 'negocios.criar', ferramenta: 'crm_criar_negocio', grupo: 'Negócios', titulo: 'Criar negócio', metodo: 'POST', caminho: '/negocios', escopo: 'escrita',
    descricao: 'Cria um negócio no funil, com contato, empresa, valor ou produtos, previsão, responsável e campos personalizados. Sem empresa, usa a do contato.',
    entrada: () => { const c = entradaNegocio(); return z.object({ titulo: c.titulo, ...Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'titulo').map(([k, v]) => [k, v.optional()])) as Omit<{ [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> }, 'titulo'>,
      itens: z.array(itemEntrada()).max(100).optional().describe('Produtos e serviços (o valor vira a soma).') }).strict() },
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId, e = x.e
      const { pipelineId, stageId } = await acharFunilEtapa(q, ws, e.funil, e.etapa)
      let empresa = e.empresa_id ?? null
      if (e.contato_id) { const k = await precisaContato(q, ws, e.contato_id); empresa ??= k.company_id }
      if (e.empresa_id) await empresaPorNomeOuId(q, ws, { empresa_id: e.empresa_id })
      const fields = await camposConferidos(q, ws, 'negocio', {}, e.campos, true)
      const dono = e.responsavel === undefined ? (await q<{ assign_mode: string }>('SELECT assign_mode FROM crm.pipelines WHERE id = $1', [pipelineId]))[0].assign_mode === 'rodizio' ? null : x.p.userId : quem(x.p, e.responsavel)
      const [d] = await q<{ id: string; owner: string | null }>(`INSERT INTO crm.deals (workspace_id, pipeline_id, stage_id, title, value, contact_id, company_id, expected_close, owner, notes, source, fields, position)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, extract(epoch FROM now())) RETURNING id, owner`,
      [ws, pipelineId, stageId, e.titulo, e.valor ?? null, e.contato_id ?? null, empresa, e.previsao ?? null, dono, e.anotacoes ?? null, e.origem ?? null, fields])
      if (e.itens?.length) await gravarItens(q, ws, d.id, e.itens)
      const [v] = await q<{ value: string | null }>('SELECT value::text FROM crm.deals WHERE id = $1', [d.id])
      return semVazios({ negocio_id: d.id, criado: true, valor: num(v.value), responsavel_id: d.owner, link: linkNegocio(x.origem, d.id) })
    }) }),

  op({ id: 'negocios.alterar', ferramenta: 'crm_alterar_negocio', grupo: 'Negócios', titulo: 'Alterar ou mover negócio', metodo: 'PATCH', caminho: '/negocios/{id}', escopo: 'escrita',
    descricao: 'Altera título, valor, etapa (move no funil; ganho/perdido fecha), contato, empresa, previsão, responsável, anotações, campos e motivo da perda. Só o que for enviado muda.',
    entrada: () => { const c = entradaNegocio(); return z.object({ id: uuid('Negócio.'), ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> },
      motivo_perda: z.string().max(300).nullable().optional().describe('Por que foi perdido (ao mover para uma etapa de perda).'),
      posicao: z.number().optional().describe('Ordem dentro da etapa no quadro (menor fica em cima).') }).strict() },
    executar: x => escrevendo(x, async q => {
      const ws = x.p.orgId, e = x.e
      const [atual] = await q<{ pipeline_id: string; fields: Record<string, unknown> }>('SELECT pipeline_id, fields FROM crm.deals WHERE id = $1 AND workspace_id = $2', [e.id, ws])
      if (!atual) throw naoAchou('Negócio')
      const { pipelineId, stageId } = e.funil || e.etapa ? await acharFunilEtapa(q, ws, e.funil, e.etapa, atual.pipeline_id) : { pipelineId: undefined, stageId: undefined }
      if (e.contato_id) await precisaContato(q, ws, e.contato_id)
      if (e.empresa_id) await empresaPorNomeOuId(q, ws, { empresa_id: e.empresa_id })
      const fields = e.campos ? await camposConferidos(q, ws, 'negocio', atual.fields, e.campos) : undefined
      const { sets, vals } = montarUpdate([['pipeline_id', pipelineId !== atual.pipeline_id ? pipelineId : undefined], ['stage_id', stageId], ['title', e.titulo], ['value', e.valor],
        ['contact_id', e.contato_id], ['company_id', e.empresa_id], ['expected_close', e.previsao], ['owner', quem(x.p, e.responsavel)], ['notes', e.anotacoes], ['source', e.origem],
        ['fields', fields], ['lost_reason', e.motivo_perda], ['position', e.posicao]])
      if (!sets.length) throw invalido('Nada para alterar.')
      await q(`UPDATE crm.deals SET ${sets.join(', ')} WHERE id = $1`, [e.id, ...vals])
      const [d] = await q<NegocioLinha>(`${NEGOCIO_SQL} WHERE d.id = $1`, [e.id])
      return { ...negocioResumo(d, x.origem), alterado: true }
    }) }),

  op({ id: 'negocios.excluir', ferramenta: 'crm_excluir_negocio', grupo: 'Negócios', titulo: 'Excluir negócio', metodo: 'DELETE', caminho: '/negocios/{id}', escopo: 'escrita',
    descricao: 'Apaga o negócio com os produtos, o histórico e as atividades dele. Para registrar que não deu certo, mova para a etapa de perda.',
    entrada: () => z.object({ id: uuid('Negócio.') }).strict(), impacto: () => 'Apagar o negócio com produtos, histórico e atividades. Não dá para desfazer.',
    executar: x => escrevendo(x, async q => {
      const r = await q('DELETE FROM crm.deals WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId])
      if (!r.length) throw naoAchou('Negócio')
      return { negocio_id: x.e.id, excluido: true }
    }) }),

  op({ id: 'negocios.itens', ferramenta: 'crm_produtos_do_negocio', grupo: 'Negócios', titulo: 'Produtos do negócio', metodo: 'PUT', caminho: '/negocios/{id}/itens', escopo: 'escrita',
    descricao: 'Troca a lista de produtos e serviços do negócio (quantidade, preço, desconto, e o produto do ERP quando houver). O valor do negócio passa a ser a soma.',
    entrada: () => z.object({ id: uuid('Negócio.'), itens: z.array(itemEntrada()).max(100).describe('A lista completa (vazia tira todos e mantém o valor atual).') }).strict(),
    executar: x => escrevendo(x, async q => {
      const [d] = await q('SELECT id FROM crm.deals WHERE id = $1 AND workspace_id = $2', [x.e.id, x.p.orgId])
      if (!d) throw naoAchou('Negócio')
      await gravarItens(q, x.p.orgId, x.e.id, x.e.itens)
      const [v] = await q<{ value: string | null }>('SELECT value::text FROM crm.deals WHERE id = $1', [x.e.id])
      return { negocio_id: x.e.id, itens: x.e.itens.length, valor: num(v.value) }
    }) }),

  op({ id: 'negocios.previsao', ferramenta: 'crm_previsao_vendas', grupo: 'Negócios', titulo: 'Previsão de vendas', metodo: 'GET', caminho: '/negocios/previsao', escopo: 'leitura',
    descricao: 'Quanto deve entrar por mês: negócios abertos pela data de previsão, valor total e ponderado (valor × probabilidade da etapa), e o que já foi ganho em cada mês. Também por responsável.',
    entrada: () => z.object({ funil: z.string().max(80).optional().describe('Funil (nome ou id).'), meses: z.number().int().min(1).max(24).default(6).describe('Quantos meses a partir deste.'),
      responsavel: pessoa().optional() }).strict(),
    executar: x => comoPessoa(x, async q => {
      // Filtro dos negócios (funil, responsável), com os parâmetros depois dos que a consulta já usa.
      const filtro = (inicio: unknown[]) => {
        const params = [...inicio], where = ['d.workspace_id = $1']
        if (x.e.funil) { params.push(x.e.funil); where.push(/^[0-9a-f-]{36}$/i.test(x.e.funil) ? `d.pipeline_id = $${params.length}::uuid` : `d.pipeline_id IN (SELECT id FROM crm.pipelines WHERE lower(name) = lower($${params.length}))`) }
        if (x.e.responsavel) { params.push(quem(x.p, x.e.responsavel)); where.push(`d.owner IS NOT DISTINCT FROM $${params.length}`) }
        return { params, where: where.join(' AND ') }
      }
      const f1 = filtro([x.p.orgId, x.e.meses])
      const meses = await q<{ mes: string; abertos: number; valor: string | null; ponderado: string | null; ganhos: number; ganho: string | null }>(`
        WITH m AS (SELECT to_char(g, 'YYYY-MM') AS mes FROM generate_series(date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'), date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo') + make_interval(months => $2 - 1), interval '1 month') g),
        d AS (SELECT d.*, s.kind, coalesce(s.probability, 50) AS prob FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE ${f1.where})
        SELECT m.mes,
          (SELECT count(*) FROM d WHERE d.kind = 'aberto' AND to_char(coalesce(d.expected_close, now()::date), 'YYYY-MM') = m.mes)::int AS abertos,
          (SELECT sum(value) FROM d WHERE d.kind = 'aberto' AND to_char(coalesce(d.expected_close, now()::date), 'YYYY-MM') = m.mes)::text AS valor,
          (SELECT sum(value * prob / 100.0) FROM d WHERE d.kind = 'aberto' AND to_char(coalesce(d.expected_close, now()::date), 'YYYY-MM') = m.mes)::text AS ponderado,
          (SELECT count(*) FROM d WHERE d.kind = 'ganho' AND to_char(d.closed_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = m.mes)::int AS ganhos,
          (SELECT sum(value) FROM d WHERE d.kind = 'ganho' AND to_char(d.closed_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') = m.mes)::text AS ganho
        FROM m ORDER BY m.mes`, f1.params)
      const f2 = filtro([x.p.orgId])
      const [atrasados] = await q<{ n: number; valor: string | null }>(`SELECT count(*)::int AS n, sum(d.value)::text AS valor FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id
        WHERE ${f2.where} AND s.kind = 'aberto' AND d.expected_close < date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')`, f2.params)
      const porPessoa = await q<{ owner: string | null; abertos: number; valor: string | null; ponderado: string | null }>(`SELECT d.owner, count(*)::int AS abertos, sum(d.value)::text AS valor,
          sum(d.value * coalesce(s.probability, 50) / 100.0)::text AS ponderado FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id
        WHERE ${f2.where} AND s.kind = 'aberto' GROUP BY d.owner ORDER BY 4 DESC NULLS LAST`, f2.params)
      const r2 = (v: string | null) => Math.round(Number(v ?? 0) * 100) / 100
      return { meses: meses.map(m => ({ mes: m.mes, negocios_abertos: m.abertos, valor: r2(m.valor), valor_ponderado: r2(m.ponderado), ganhos: m.ganhos, valor_ganho: r2(m.ganho) })),
        previsao_vencida: { negocios: atrasados.n, valor: r2(atrasados.valor) },
        por_responsavel: porPessoa.map(p => semVazios({ responsavel_id: p.owner ?? 'ninguem', e_voce: p.owner === x.p.userId || undefined, negocios_abertos: p.abertos, valor: r2(p.valor), valor_ponderado: r2(p.ponderado) })),
        observacao: 'Sem previsão, o negócio conta no mês atual; sem probabilidade na etapa, conta 50%.' }
    }) }),

  op({ id: 'motivos.listar', grupo: 'Negócios', titulo: 'Motivos de perda', metodo: 'GET', caminho: '/motivos-perda', escopo: 'leitura',
    descricao: 'Os motivos de perda padronizados (aparecem para escolher ao marcar um negócio como perdido), com quantos negócios perdidos cada um tem.',
    entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ motivos: (await q<{ id: string; name: string; n: number }>(`SELECT r.id, r.name, (SELECT count(*) FROM crm.deals d WHERE d.workspace_id = r.workspace_id AND lower(d.lost_reason) = lower(r.name))::int AS n
      FROM crm.lost_reasons r WHERE r.workspace_id = $1 ORDER BY r.position, r.name`, [x.p.orgId])).map(r => ({ id: r.id, nome: r.name, negocios: r.n })) })) }),

  op({ id: 'motivos.salvar', grupo: 'Negócios', titulo: 'Definir motivos de perda', metodo: 'PUT', caminho: '/motivos-perda', escopo: 'escrita',
    descricao: 'Troca a lista de motivos de perda (ex.: Preço, Concorrente, Sem resposta, Sem orçamento).',
    entrada: () => z.object({ motivos: z.array(z.string().trim().min(1).max(120)).max(50).describe('Os motivos, em ordem.') }).strict(),
    executar: x => escrevendo(x, async q => {
      await q('DELETE FROM crm.lost_reasons WHERE workspace_id = $1', [x.p.orgId])
      const vistos = new Set<string>()
      for (const [i, m] of x.e.motivos.entries()) { if (vistos.has(m.toLowerCase())) continue; vistos.add(m.toLowerCase()); await q('INSERT INTO crm.lost_reasons (workspace_id, name, position) VALUES ($1, $2, $3)', [x.p.orgId, m, i]) }
      return { motivos: vistos.size }
    }) }),
]

// ---------------------------------------------------------------- atividades e agenda

type AtividadeLinha = { id: string; kind: string; title: string; notes: string | null; due_at: string | null; ends_at: string | null; done_at: string | null; assignee: string | null; outcome: string | null
  location: string | null; contact_id: string | null; contact: string | null; deal_id: string | null; deal: string | null; company_id: string | null; company: string | null; created_at: string }
const ATIVIDADE_SQL = `SELECT t.id, t.kind, t.title, t.notes, t.due_at, t.ends_at, t.done_at, t.assignee, t.outcome, t.location, t.contact_id, k.name AS contact, t.deal_id, d.title AS deal,
    t.company_id, co.name AS company, t.created_at
  FROM crm.tasks t LEFT JOIN crm.contacts k ON k.id = t.contact_id LEFT JOIN crm.deals d ON d.id = t.deal_id LEFT JOIN crm.companies co ON co.id = t.company_id`
const atividadeResumo = (a: AtividadeLinha) => semVazios({
  id: a.id, tipo: a.kind, titulo: a.title, anotacoes: a.notes, inicio: a.due_at, fim: a.ends_at, concluida_em: a.done_at, atrasada: !a.done_at && !!a.due_at && new Date(a.due_at) < new Date() ? true : undefined,
  responsavel_id: a.assignee, resultado: a.outcome, local: a.location, contato: a.contact, contato_id: a.contact_id, negocio: a.deal, negocio_id: a.deal_id, empresa: a.company, empresa_id: a.company_id,
})
const entradaAtividade = () => ({
  tipo: z.enum(TIPOS_ATIVIDADE).describe('tarefa, ligacao, reuniao, email, visita ou mensagem.'), titulo: z.string().trim().min(1).max(200).describe('O que fazer, ex.: Ligar para apresentar proposta.'),
  inicio: quando('Quando (início)').nullable(), fim: quando('Fim (reuniões e visitas)').nullable(), contato_id: uuid('Contato.').nullable(), negocio_id: uuid('Negócio.').nullable(),
  empresa_id: uuid('Empresa.').nullable(), responsavel: pessoa(), anotacoes: z.string().max(2000).nullable().describe('Anotações.'), local: z.string().max(300).nullable().describe('Local ou link da reunião.'),
})
function erroDeReferencia(err: unknown): never {
  if ((err as { code?: string }).code === '23514') throw invalido('O fim precisa ser depois do início.')
  if (/row-level security|foreign key/.test((err as Error).message ?? '')) throw invalido('Contato, negócio ou empresa não são desta empresa (ou seu perfil só pode visualizar).')
  throw err
}

export const OPERACOES_ATIVIDADES: OperacaoCrm[] = [
  op({ id: 'atividades.listar', ferramenta: 'crm_listar_atividades', grupo: 'Atividades', titulo: 'Atividades e agenda', metodo: 'GET', caminho: '/atividades', escopo: 'leitura',
    descricao: 'Tarefas, ligações, reuniões, e-mails e visitas da equipe, com contato, negócio e empresa. Use de/ate para a agenda de um período.',
    entrada: () => z.object({ situacao: z.enum(['pendentes', 'atrasadas', 'hoje', 'concluidas', 'todas']).default('pendentes').describe('Quais trazer.'), tipo: z.enum(TIPOS_ATIVIDADE).optional().describe('Só deste tipo.'),
      de: quando('A partir de').optional(), ate: quando('Até').optional(), responsavel: pessoa().optional(), contato_id: uuid('Contato.').optional(), negocio_id: uuid('Negócio.').optional(),
      empresa_id: uuid('Empresa.').optional(), limite: limite(500, 100) }).strict(),
    executar: x => comoPessoa(x, async q => {
      const e = x.e, where = ['t.workspace_id = $1'], params: unknown[] = [x.p.orgId]
      const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)) }
      where.push({ pendentes: 't.done_at IS NULL', atrasadas: 't.done_at IS NULL AND t.due_at < now()', concluidas: 't.done_at IS NOT NULL', todas: 'true',
        hoje: `t.done_at IS NULL AND (t.due_at AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date` }[e.situacao])
      if (e.tipo) add('t.kind = ?', e.tipo)
      if (e.de) add('coalesce(t.ends_at, t.due_at) >= ?::timestamptz', e.de)
      if (e.ate) add('t.due_at <= ?::timestamptz', e.ate)
      if (e.responsavel) { const r = quem(x.p, e.responsavel); if (r === null) where.push('t.assignee IS NULL'); else add('t.assignee = ?', r) }
      if (e.contato_id) add('t.contact_id = ?', e.contato_id)
      if (e.negocio_id) add('t.deal_id = ?', e.negocio_id)
      if (e.empresa_id) add('(t.company_id = ? OR t.contact_id IN (SELECT id FROM crm.contacts WHERE company_id = ?))', e.empresa_id)
      const rows = await q<AtividadeLinha>(`${ATIVIDADE_SQL} WHERE ${where.join(' AND ')} ORDER BY ${e.situacao === 'concluidas' ? 't.done_at DESC' : 't.due_at NULLS LAST, t.created_at'} LIMIT ${e.limite}`, params)
      return { atividades: rows.map(atividadeResumo), mostrando: rows.length, link: `${x.origem}/crm/atividades` }
    }) }),

  op({ id: 'atividades.criar', ferramenta: 'crm_criar_atividade', grupo: 'Atividades', titulo: 'Agendar atividade', metodo: 'POST', caminho: '/atividades', escopo: 'escrita',
    descricao: 'Agenda uma tarefa, ligação, reunião, e-mail, visita ou mensagem, ligada a contato, negócio e/ou empresa. Para registrar algo que já aconteceu, envie concluida: true e o resultado.',
    entrada: () => { const c = entradaAtividade(); return z.object({ tipo: c.tipo.default('tarefa'), titulo: c.titulo, inicio: c.inicio.optional(), fim: c.fim.optional(), contato_id: c.contato_id.optional(),
      negocio_id: c.negocio_id.optional(), empresa_id: c.empresa_id.optional(), responsavel: c.responsavel.default('eu'), anotacoes: c.anotacoes.optional(), local: c.local.optional(),
      concluida: z.boolean().default(false).describe('Já foi feita (registro).'), resultado: z.string().max(2000).optional().describe('Como foi (com concluida: true).') }).strict() },
    executar: x => escrevendo(x, async q => {
      const e = x.e
      let contato = e.contato_id ?? null
      if (e.negocio_id && !contato) { const [d] = await q<{ contact_id: string | null }>('SELECT contact_id FROM crm.deals WHERE id = $1 AND workspace_id = $2', [e.negocio_id, x.p.orgId]); if (!d) throw naoAchou('Negócio'); contato = d.contact_id }
      const [t] = await q<{ id: string }>(`INSERT INTO crm.tasks (workspace_id, kind, title, due_at, ends_at, contact_id, deal_id, company_id, assignee, notes, location, done_at, outcome)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [x.p.orgId, e.tipo, e.titulo, e.inicio ?? null, e.fim ?? null, contato, e.negocio_id ?? null, e.empresa_id ?? null, quem(x.p, e.responsavel) ?? null, e.anotacoes ?? null, e.local ?? null,
        e.concluida ? new Date().toISOString() : null, e.resultado ?? null]).catch(erroDeReferencia)
      return { atividade_id: t.id, criada: true, link: `${x.origem}/crm/atividades` }
    }) }),

  op({ id: 'atividades.alterar', ferramenta: 'crm_alterar_atividade', grupo: 'Atividades', titulo: 'Concluir, reagendar ou alterar atividade', metodo: 'PATCH', caminho: '/atividades/{id}', escopo: 'escrita',
    descricao: 'Conclui (com o resultado), reabre, reagenda ou altera uma atividade. Só o que for enviado muda.',
    entrada: () => { const c = entradaAtividade(); return z.object({ id: uuid('Atividade.'), ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof c]: z.ZodOptional<(typeof c)[K]> },
      concluida: z.boolean().optional().describe('true conclui; false reabre.'), resultado: z.string().max(2000).nullable().optional().describe('Como foi.') }).strict() },
    executar: x => escrevendo(x, async q => {
      const e = x.e
      const { sets, vals } = montarUpdate([['kind', e.tipo], ['title', e.titulo], ['due_at', e.inicio], ['ends_at', e.fim], ['contact_id', e.contato_id], ['deal_id', e.negocio_id], ['company_id', e.empresa_id],
        ['assignee', quem(x.p, e.responsavel)], ['notes', e.anotacoes], ['location', e.local], ['outcome', e.resultado]])
      if (e.concluida !== undefined) sets.push(`done_at = ${e.concluida ? 'coalesce(done_at, now())' : 'NULL'}`)
      if (!sets.length) throw invalido('Nada para alterar.')
      const r = await q(`UPDATE crm.tasks SET ${sets.join(', ')} WHERE id = $1 AND workspace_id = $${vals.length + 2} RETURNING id`, [e.id, ...vals, x.p.orgId]).catch(erroDeReferencia)
      if (!r.length) throw naoAchou('Atividade')
      const [a] = await q<AtividadeLinha>(`${ATIVIDADE_SQL} WHERE t.id = $1`, [e.id])
      return { ...atividadeResumo(a), alterada: true }
    }) }),

  op({ id: 'atividades.excluir', grupo: 'Atividades', titulo: 'Excluir atividade', metodo: 'DELETE', caminho: '/atividades/{id}', escopo: 'escrita',
    descricao: 'Apaga a atividade.', entrada: () => z.object({ id: uuid('Atividade.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const r = await q('DELETE FROM crm.tasks WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId])
      if (!r.length) throw naoAchou('Atividade')
      return { atividade_id: x.e.id, excluida: true }
    }) }),
]
