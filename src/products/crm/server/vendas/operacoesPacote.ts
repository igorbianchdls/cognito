// Operações do pacote de vendas do CRM: regras automáticas, formulários de captura, preferências (lembretes e
// visibilidade), metas e o relatório de vendas. Entram na mesma lista das outras (API v1, conector, CLI, telas).
import { z } from 'zod'
import { InboxError, requireWriter, type Person, type Query } from '../core/db'
import { CAMPOS_PADRAO } from './formularios'
import { period } from '../relatorios/reports'
import { GATILHOS } from './regrasVendas'
import type { DepsCrm, OperacaoCrm } from '../api/operacao'
import { ponteErpPadrao, type PonteErp } from '../integracoes/erp'
import { isCategoria, secoesPorCategoria } from '@/products/plataforma/shared/categorias'

type Exec<E> = { p: Person; e: E; origem: string; d: DepsCrm }
function op<S extends z.AnyZodObject>(o: Omit<OperacaoCrm, 'entrada' | 'executar' | 'impacto'> & { entrada: () => S
  impacto?: (e: z.infer<S>) => string | null; executar: (x: Exec<z.infer<S>>) => Promise<unknown> }): OperacaoCrm {
  return o as unknown as OperacaoCrm
}
const uuid = (d: string) => z.string().uuid().describe(d)
const comoPessoa = <T>(x: Exec<unknown>, fn: (q: Query) => Promise<T>) => x.d.db.asPerson(x.p, fn)
const escrevendo = <T>(x: Exec<unknown>, fn: (q: Query) => Promise<T>) => x.d.db.asPerson(x.p, async q => { await requireWriter(q, x.p.orgId); return fn(q) })
const invalido = (m: string) => new InboxError('INVALID', m, 400)
const r2 = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100
const mesDe = (s: string) => { if (!/^\d{4}-\d{2}$/.test(s)) throw invalido('Mês no formato AAAA-MM.'); return `${s}-01` }

/**
 * Onde fica a meta da empresa: no ERP, quando a categoria dela tem o ERP (uma meta só para os dois produtos, com o
 * realizado das vendas confirmadas); senão no CRM, com os negócios ganhos.
 */
async function metasNoErp(d: DepsCrm, orgId: string): Promise<NonNullable<PonteErp['metas']> | null> {
  const [e] = await d.db.service<{ categoria: string | null }>('SELECT categoria FROM shared.empresas WHERE clerk_organization_id = $1', [orgId])
  return isCategoria(e?.categoria) && secoesPorCategoria[e.categoria].includes('vendas') ? (d.erp ?? ponteErpPadrao).metas ?? null : null
}

const acao = () => z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('criar_atividade'), atividade: z.enum(['tarefa', 'ligacao', 'reuniao', 'email', 'visita', 'mensagem']).describe('Tipo da atividade.'),
    titulo: z.string().trim().min(1).max(200).describe('Título; aceita {{negocio}}, {{contato}}, {{primeiro_nome}}, {{etapa}}.'), em_dias: z.number().int().min(0).max(365).default(0).describe('Para daqui a quantos dias.'),
    responsavel: z.string().max(80).default('dono').describe('"dono" (o responsável pelo negócio) ou o id de uma pessoa.') }).strict(),
  z.object({ tipo: z.literal('atribuir'), pessoa: z.string().min(1).max(80).describe('Id da pessoa ou "ninguem".') }).strict(),
  z.object({ tipo: z.literal('etiquetar'), etiqueta: z.string().trim().min(1).max(40).describe('Etiqueta para o contato (criada se não existir).') }).strict(),
  z.object({ tipo: z.literal('iniciar_automacao'), automacao_id: uuid('Automação ativa (de crm_listar_automacoes), que pode mandar mensagem ao contato.') }).strict(),
]).describe('Uma ação.')
const ROTULO_GATILHO: Record<string, string> = { criado: 'negócio criado', entrou_etapa: 'entrou na etapa', ganho: 'negócio ganho', perdido: 'negócio perdido', parado: 'parado sem atividade' }

export const OPERACOES_VENDAS: OperacaoCrm[] = [
  op({ id: 'times.listar', grupo: 'Gestão', titulo: 'Times', metodo: 'GET', caminho: '/times', escopo: 'leitura',
    descricao: 'Os times da equipe (para o rodízio de conversas e de negócios), com as pessoas e quem está disponível.', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ times: (await q<{ id: string; name: string; membros: { user_id: string; available: boolean }[] | null }>(`SELECT t.id, t.name,
        (SELECT json_agg(json_build_object('user_id', m.user_id, 'available', m.available)) FROM crm.team_members m WHERE m.team_id = t.id) AS membros
      FROM crm.teams t WHERE t.workspace_id = $1 ORDER BY t.name`, [x.p.orgId])).map(t => ({ id: t.id, nome: t.name, pessoas: t.membros?.length ?? 0,
      membros: (t.membros ?? []).map(m => ({ responsavel_id: m.user_id, disponivel: m.available })) })) })) }),

  op({ id: 'regras.listar', ferramenta: 'crm_listar_regras', grupo: 'Automação de vendas', titulo: 'Regras automáticas de vendas', metodo: 'GET', caminho: '/regras', escopo: 'leitura',
    descricao: 'As regras que agem sozinhas quando um negócio é criado, entra numa etapa, é ganho, é perdido ou fica parado (criar atividade, trocar responsável, etiquetar, iniciar automação), com as últimas execuções.',
    entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => {
      const regras = await q<{ id: string; name: string; active: boolean; trigger: string; pipeline: string | null; pipeline_id: string | null; stage: string | null; stage_id: string | null; days: number | null; actions: unknown[]; n: number; ultima: string | null }>(`
        SELECT r.id, r.name, r.active, r.trigger, p.name AS pipeline, r.pipeline_id, s.name AS stage, r.stage_id, r.days, r.actions,
          (SELECT count(*) FROM crm.rule_runs x WHERE x.rule_id = r.id)::int AS n, (SELECT max(ran_at) FROM crm.rule_runs x WHERE x.rule_id = r.id) AS ultima
        FROM crm.deal_rules r LEFT JOIN crm.pipelines p ON p.id = r.pipeline_id LEFT JOIN crm.pipeline_stages s ON s.id = r.stage_id WHERE r.workspace_id = $1 ORDER BY r.created_at`, [x.p.orgId])
      return { regras: regras.map(r => ({ id: r.id, nome: r.name, ativa: r.active, gatilho: r.trigger, quando: `${ROTULO_GATILHO[r.trigger]}${r.stage ? ` "${r.stage}"` : ''}${r.days ? ` há ${r.days} dias` : ''}${r.pipeline ? ` (funil ${r.pipeline})` : ''}`,
        funil_id: r.pipeline_id ?? undefined, etapa_id: r.stage_id ?? undefined, dias: r.days ?? undefined, acoes: r.actions, execucoes: r.n, ultima_execucao: r.ultima ?? undefined })), link: `${x.origem}/crm/configuracoes` }
    }) }),

  op({ id: 'regras.salvar', ferramenta: 'crm_salvar_regra', grupo: 'Automação de vendas', titulo: 'Criar ou alterar regra de vendas', metodo: 'PUT', caminho: '/regras', escopo: 'escrita',
    descricao: 'Cria (sem id) ou altera uma regra: quando (criado, entrou_etapa com etapa_id, ganho, perdido, parado com dias) e o que fazer (até 10 ações). Só age em eventos depois de criada.',
    entrada: () => z.object({ id: uuid('Regra a alterar.').optional(), nome: z.string().trim().min(1).max(80).describe('Nome, ex.: Proposta enviada → ligar em 2 dias.'),
      gatilho: z.enum(GATILHOS).describe('Quando agir.'), funil_id: uuid('Só neste funil (omita para todos).').nullable().optional(), etapa_id: uuid('Etapa (para entrou_etapa).').nullable().optional(),
      dias: z.number().int().min(1).max(365).nullable().optional().describe('Dias sem atividade (para parado).'), acoes: z.array(acao()).min(1).max(10).describe('O que fazer.'),
      ativa: z.boolean().default(true).describe('Ligada ou pausada.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const e = x.e, ws = x.p.orgId
      if (e.gatilho === 'entrou_etapa' && !e.etapa_id) throw invalido('Escolha a etapa (etapa_id).')
      if (e.gatilho === 'parado' && !e.dias) throw invalido('Informe depois de quantos dias sem atividade (dias).')
      if (e.etapa_id) { const [s] = await q<{ pipeline_id: string }>('SELECT pipeline_id FROM crm.pipeline_stages WHERE id = $1 AND workspace_id = $2', [e.etapa_id, ws]); if (!s) throw new InboxError('NOT_FOUND', 'Etapa não encontrada.', 404) }
      if (e.funil_id) { const [p] = await q('SELECT 1 FROM crm.pipelines WHERE id = $1 AND workspace_id = $2', [e.funil_id, ws]); if (!p) throw new InboxError('NOT_FOUND', 'Funil não encontrado.', 404) }
      for (const a of e.acoes) if (a.tipo === 'iniciar_automacao') { const [f] = await q('SELECT 1 FROM crm.flows WHERE id = $1 AND workspace_id = $2', [a.automacao_id, ws]); if (!f) throw new InboxError('NOT_FOUND', 'Automação não encontrada.', 404) }
      const vals = [ws, e.nome, e.ativa, e.gatilho, e.funil_id ?? null, e.gatilho === 'entrou_etapa' ? e.etapa_id : null, e.gatilho === 'parado' ? e.dias : null, JSON.stringify(e.acoes)]
      const r = e.id ? await q<{ id: string }>(`UPDATE crm.deal_rules SET name = $2, active = $3, trigger = $4, pipeline_id = $5, stage_id = $6, days = $7, actions = $8::jsonb WHERE id = $9 AND workspace_id = $1 RETURNING id`, [...vals, e.id])
        : await q<{ id: string }>(`INSERT INTO crm.deal_rules (workspace_id, name, active, trigger, pipeline_id, stage_id, days, actions) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb) RETURNING id`, vals)
      if (!r.length) throw new InboxError('NOT_FOUND', 'Regra não encontrada.', 404)
      return { regra_id: r[0].id }
    }) }),

  op({ id: 'regras.excluir', grupo: 'Automação de vendas', titulo: 'Excluir regra', metodo: 'DELETE', caminho: '/regras/{id}', escopo: 'escrita', descricao: 'Apaga a regra e o registro das execuções.',
    entrada: () => z.object({ id: uuid('Regra.') }).strict(),
    executar: x => escrevendo(x, async q => { const r = await q('DELETE FROM crm.deal_rules WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId]); if (!r.length) throw new InboxError('NOT_FOUND', 'Regra não encontrada.', 404); return { excluida: true } }) }),

  op({ id: 'formularios.listar', ferramenta: 'crm_listar_formularios', grupo: 'Captura', titulo: 'Formulários de captura', metodo: 'GET', caminho: '/formularios', escopo: 'leitura',
    descricao: 'Os formulários públicos que viram contato (e negócio): o link para divulgar, o código para pôr no site e quantos envios tiveram.',
    entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => ({ formularios: (await q<{ id: string; name: string; token: string; title: string | null; fields: unknown[]; pipeline_id: string | null; stage_id: string | null; tag: string | null; flow_id: string | null; success_message: string | null; active: boolean; submissions: number }>(
      'SELECT id, name, token, title, fields, pipeline_id, stage_id, tag, flow_id, success_message, active, submissions FROM crm.forms WHERE workspace_id = $1 ORDER BY created_at', [x.p.orgId])).map(f => ({
      id: f.id, nome: f.name, titulo: f.title ?? undefined, campos: f.fields, funil_id: f.pipeline_id ?? undefined, etapa_id: f.stage_id ?? undefined, etiqueta: f.tag ?? undefined, automacao_id: f.flow_id ?? undefined,
      mensagem_sucesso: f.success_message ?? undefined, ativo: f.active, envios: f.submissions, link: `${x.origem}/f/${f.token}`, envio_api: `${x.origem}/api/crm/formulario/${f.token}` })) })) }),

  op({ id: 'formularios.salvar', ferramenta: 'crm_salvar_formulario', grupo: 'Captura', titulo: 'Criar ou alterar formulário', metodo: 'PUT', caminho: '/formularios', escopo: 'escrita',
    descricao: 'Cria (sem id) ou altera um formulário de captura: campos, etiqueta, funil/etapa onde abrir o negócio, automação a iniciar e a mensagem de sucesso.',
    entrada: () => z.object({ id: uuid('Formulário a alterar.').optional(), nome: z.string().trim().min(1).max(80).describe('Nome interno (vira a origem do contato).'),
      titulo: z.string().max(120).nullable().optional().describe('Título na página.'), campos: z.array(z.object({ chave: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/).describe('Chave (nome, email e telefone vão para o contato; as outras viram campos).'),
        rotulo: z.string().trim().min(1).max(60).describe('Rótulo.'), tipo: z.enum(['texto', 'email', 'telefone', 'texto_longo']).describe('Tipo.'), obrigatorio: z.boolean().default(false).describe('Obrigatório.') }).strict()).min(1).max(15).optional().describe('Campos (padrão: nome, e-mail, WhatsApp, mensagem).'),
      funil_id: uuid('Abrir negócio neste funil.').nullable().optional(), etapa_id: uuid('Etapa (padrão: a primeira).').nullable().optional(), etiqueta: z.string().max(40).nullable().optional().describe('Etiqueta para quem enviar.'),
      automacao_id: uuid('Automação a iniciar.').nullable().optional(), mensagem_sucesso: z.string().max(300).nullable().optional().describe('Mensagem depois do envio.'), ativo: z.boolean().default(true).describe('Recebendo envios.') }).strict(),
    executar: x => escrevendo(x, async q => {
      const e = x.e
      const campos = e.campos ?? CAMPOS_PADRAO
      if (!campos.some(c => c.chave === 'email' || c.chave === 'telefone')) throw invalido('O formulário precisa de um campo email ou telefone.')
      const vals = [x.p.orgId, e.nome, e.titulo ?? null, JSON.stringify(campos), e.funil_id ?? null, e.etapa_id ?? null, e.etiqueta ?? null, e.automacao_id ?? null, e.mensagem_sucesso ?? null, e.ativo]
      const r = e.id ? await q<{ id: string; token: string }>(`UPDATE crm.forms SET name = $2, title = $3, fields = $4::jsonb, pipeline_id = $5, stage_id = $6, tag = $7, flow_id = $8, success_message = $9, active = $10
          WHERE id = $11 AND workspace_id = $1 RETURNING id, token`, [...vals, e.id])
        : await q<{ id: string; token: string }>(`INSERT INTO crm.forms (workspace_id, name, title, fields, pipeline_id, stage_id, tag, flow_id, success_message, active) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10) RETURNING id, token`, vals)
      if (!r.length) throw new InboxError('NOT_FOUND', 'Formulário não encontrado.', 404)
      return { formulario_id: r[0].id, link: `${x.origem}/f/${r[0].token}` }
    }) }),

  op({ id: 'formularios.excluir', grupo: 'Captura', titulo: 'Excluir formulário', metodo: 'DELETE', caminho: '/formularios/{id}', escopo: 'escrita', descricao: 'Apaga o formulário (o link deixa de funcionar).',
    entrada: () => z.object({ id: uuid('Formulário.') }).strict(),
    executar: x => escrevendo(x, async q => { const r = await q('DELETE FROM crm.forms WHERE id = $1 AND workspace_id = $2 RETURNING id', [x.e.id, x.p.orgId]); if (!r.length) throw new InboxError('NOT_FOUND', 'Formulário não encontrado.', 404); return { excluido: true } }) }),

  op({ id: 'preferencias.ler', grupo: 'Gestão', titulo: 'Preferências do CRM', metodo: 'GET', caminho: '/preferencias', escopo: 'leitura',
    descricao: 'Lembretes (minutos antes, resumo diário) e visibilidade (todos veem tudo, ou cada vendedor vê os seus negócios e atividades).', entrada: () => z.object({}).strict(),
    executar: x => comoPessoa(x, async q => {
      const [s] = await q<{ reminder_minutes: number; daily_digest: boolean; visibility: string }>('SELECT reminder_minutes, daily_digest, visibility FROM crm.settings WHERE workspace_id = $1', [x.p.orgId])
      const [papel] = await q<{ role: string | null }>('SELECT acesso.member_role($1) AS role', [x.p.orgId])
      return { lembrete_minutos: s?.reminder_minutes ?? 15, resumo_diario: s?.daily_digest ?? true, visibilidade: s?.visibility ?? 'todos', voce_ve_tudo: (s?.visibility ?? 'todos') === 'todos' || ['owner', 'admin'].includes(papel?.role ?? '') }
    }) }),

  op({ id: 'preferencias.salvar', ferramenta: 'crm_preferencias', grupo: 'Gestão', titulo: 'Alterar preferências do CRM', metodo: 'PATCH', caminho: '/preferencias', escopo: 'escrita',
    descricao: 'Lembretes das atividades (minutos antes; 0 desliga), resumo diário e visibilidade: "proprios" faz cada membro ver só os negócios e atividades dele (e os sem responsável); donos e administradores veem tudo. Só donos e administradores mudam a visibilidade.',
    entrada: () => z.object({ lembrete_minutos: z.number().int().min(0).max(1440).optional().describe('Minutos antes da atividade.'), resumo_diario: z.boolean().optional().describe('Resumo às 8 h.'),
      visibilidade: z.enum(['todos', 'proprios']).optional().describe('Quem vê os negócios e atividades.') }).strict(),
    executar: x => escrevendo(x, async q => {
      if (x.e.visibilidade) { const [p] = await q<{ role: string | null }>('SELECT acesso.member_role($1) AS role', [x.p.orgId]); if (!['owner', 'admin'].includes(p?.role ?? '')) throw new InboxError('FORBIDDEN', 'Só donos e administradores mudam a visibilidade.', 403) }
      await q(`INSERT INTO crm.settings (workspace_id) VALUES ($1) ON CONFLICT DO NOTHING`, [x.p.orgId])
      const sets: string[] = [], vals: unknown[] = [x.p.orgId]
      for (const [c, v] of [['reminder_minutes', x.e.lembrete_minutos], ['daily_digest', x.e.resumo_diario], ['visibility', x.e.visibilidade]] as const) if (v !== undefined) { vals.push(v); sets.push(`${c} = $${vals.length}`) }
      if (!sets.length) throw invalido('Nada para alterar.')
      await q(`UPDATE crm.settings SET ${sets.join(', ')} WHERE workspace_id = $1`, vals)
      return { salvo: true }
    }) }),

  op({ id: 'metas.listar', ferramenta: 'crm_metas', grupo: 'Gestão', titulo: 'Metas de vendas', metodo: 'GET', caminho: '/metas', escopo: 'leitura',
    descricao: 'As metas do mês (da empresa e por vendedor) com o realizado e o percentual. Com o ERP (fonte "erp"), é a mesma meta do ERP e o realizado são as vendas confirmadas, por vendedor do ERP; só com o CRM (fonte "crm"), são os negócios ganhos, por pessoa.',
    entrada: () => z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Mês AAAA-MM (padrão: o atual).') }).strict(),
    executar: async x => {
      const mes = mesDe(x.e.mes ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7))
      const erp = await metasNoErp(x.d, x.p.orgId)
      if (erp) {
        const m = await erp.ler(x.p, mes.slice(0, 7))
        const linha = <L extends { meta: number | null; percentual: number | null }>(l: L) => ({ ...l, meta: l.meta ?? undefined, percentual: l.percentual ?? undefined })
        return { mes: mes.slice(0, 7), fonte: 'erp', empresa: m.empresa ? linha(m.empresa) : undefined, vendedores: m.vendedores.map(linha) }
      }
      return comoPessoa(x, async q => {
      const linhas = await q<{ user_id: string | null; meta: string | null; realizado: string | null; ganhos: number }>(`
        WITH g AS (SELECT d.owner, d.value FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id
          WHERE d.workspace_id = $1 AND s.kind = 'ganho' AND (d.closed_at AT TIME ZONE 'America/Sao_Paulo') >= $2::date AND (d.closed_at AT TIME ZONE 'America/Sao_Paulo') < ($2::date + interval '1 month'))
        SELECT m.user_id, m.value::text AS meta, NULL::text AS realizado, 0 AS ganhos FROM crm.goals m WHERE m.workspace_id = $1 AND m.month = $2::date
        UNION ALL SELECT owner, NULL, sum(value)::text, count(*)::int FROM g GROUP BY owner
        UNION ALL SELECT '__empresa__', NULL, sum(value)::text, count(*)::int FROM g`, [x.p.orgId, mes])
      const por = new Map<string, { meta?: number; realizado: number; ganhos: number }>()
      for (const l of linhas) {
        const k = l.user_id ?? '__empresa__'
        const atual = por.get(k) ?? { realizado: 0, ganhos: 0 }
        if (l.meta !== null) atual.meta = Number(l.meta)
        if (l.realizado !== null) { atual.realizado += Number(l.realizado); atual.ganhos += l.ganhos }
        por.set(k, atual)
      }
      const empresa = por.get('__empresa__') ?? { realizado: 0, ganhos: 0 }
      return { mes: mes.slice(0, 7), fonte: 'crm', empresa: { meta: empresa.meta, realizado: r2(empresa.realizado), negocios_ganhos: empresa.ganhos, percentual: empresa.meta ? Math.round(empresa.realizado / empresa.meta * 1000) / 10 : undefined },
        vendedores: [...por.entries()].filter(([k]) => k !== '__empresa__').map(([k, v]) => ({ responsavel_id: k, meta: v.meta, realizado: r2(v.realizado), negocios_ganhos: v.ganhos,
          percentual: v.meta ? Math.round(v.realizado / v.meta * 1000) / 10 : undefined })).sort((a, b) => b.realizado - a.realizado) }
      })
    } }),

  op({ id: 'vendas.painel_vendedor', ferramenta: 'crm_painel_vendedor', grupo: 'Gestão', titulo: 'Painel do vendedor', metodo: 'GET', caminho: '/painel-vendedor', escopo: 'leitura',
    descricao: 'O mês do vendedor num lugar só: no CRM, os negócios ganhos (e a meta, quando a empresa não usa o ERP), os abertos com previsão no mês (valor e ponderado) e os atrasados; no ERP (quando a pessoa tem acesso), vendido, meta, quanto falta, previsão do mês, comissão prevista, orçamentos abertos e o ranking da equipe. Sem responsável, é o da pessoa conectada.',
    entrada: () => z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Mês AAAA-MM (padrão: o atual).'),
      responsavel: z.string().max(80).optional().describe('Pessoa do CRM: "eu" (padrão) ou o id da pessoa.'),
      vendedor_id: z.number().int().positive().optional().describe('Vendedor do ERP (buscar_cadastros tipo vendedores); padrão: o ligado à pessoa conectada.') }).strict(),
    executar: async x => {
      const mesTxt = x.e.mes ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
      const mes = mesDe(mesTxt)
      const dono = !x.e.responsavel || x.e.responsavel === 'eu' ? x.p.userId : x.e.responsavel
      const noErp = Boolean(await metasNoErp(x.d, x.p.orgId))
      const crm = await comoPessoa(x, async q => {
        const [t] = await q<{ meta: string | null; ganhos: number; ganho: string | null; abertos: number; aberto: string | null; ponderado: string | null; atrasados: number; atrasado: string | null }>(`
          WITH d AS (SELECT d.value, d.expected_close, d.closed_at, s.kind, coalesce(s.probability, 50) AS prob FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id
            WHERE d.workspace_id = $1 AND d.owner IS NOT DISTINCT FROM $3)
          SELECT (SELECT value::text FROM crm.goals WHERE workspace_id = $1 AND month = $2::date AND user_id IS NOT DISTINCT FROM $3 LIMIT 1) AS meta,
            (SELECT count(*) FROM d WHERE kind = 'ganho' AND (closed_at AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date AND (closed_at AT TIME ZONE 'America/Sao_Paulo')::date < ($2::date + interval '1 month'))::int AS ganhos,
            (SELECT sum(value) FROM d WHERE kind = 'ganho' AND (closed_at AT TIME ZONE 'America/Sao_Paulo')::date >= $2::date AND (closed_at AT TIME ZONE 'America/Sao_Paulo')::date < ($2::date + interval '1 month'))::text AS ganho,
            (SELECT count(*) FROM d WHERE kind = 'aberto' AND expected_close >= $2::date AND expected_close < ($2::date + interval '1 month'))::int AS abertos,
            (SELECT sum(value) FROM d WHERE kind = 'aberto' AND expected_close >= $2::date AND expected_close < ($2::date + interval '1 month'))::text AS aberto,
            (SELECT sum(value * prob / 100.0) FROM d WHERE kind = 'aberto' AND expected_close >= $2::date AND expected_close < ($2::date + interval '1 month'))::text AS ponderado,
            (SELECT count(*) FROM d WHERE kind = 'aberto' AND expected_close < $2::date)::int AS atrasados,
            (SELECT sum(value) FROM d WHERE kind = 'aberto' AND expected_close < $2::date)::text AS atrasado`, [x.p.orgId, mes, dono])
        // Com o ERP a meta é uma só e vem no painel do ERP.
        const meta = noErp || t.meta === null ? undefined : Number(t.meta)
        const ganho = r2(t.ganho)
        return { responsavel_id: dono, meta, negocios_ganhos: t.ganhos, valor_ganho: ganho, percentual: meta ? Math.round(ganho / meta * 1000) / 10 : undefined,
          falta: meta ? r2(Math.max(0, meta - ganho)) : undefined,
          abertos_no_mes: { negocios: t.abertos, valor: r2(t.aberto), ponderado: r2(t.ponderado) },
          atrasados: { negocios: t.atrasados, valor: r2(t.atrasado) } }
      })
      const ponte = x.d.erp ?? ponteErpPadrao
      let erp: Record<string, unknown> | null = null, aviso_erp: string | undefined
      if (ponte.painelVendedor) {
        try { erp = await ponte.painelVendedor(x.p, { mes: mesTxt, vendedor_id: x.e.vendedor_id }) }
        catch (e) { aviso_erp = e instanceof Error ? e.message : 'ERP indisponível.' }
        if (!erp && !aviso_erp) aviso_erp = 'Sem acesso ao ERP desta empresa.'
      }
      return { mes: mesTxt, fonte_meta: noErp ? 'erp' : 'crm', crm, erp, ...(aviso_erp ? { aviso_erp } : {}), link: `${x.origem}/crm/painel-vendedor` }
    } }),

  op({ id: 'metas.salvar', ferramenta: 'crm_definir_metas', grupo: 'Gestão', titulo: 'Definir metas do mês', metodo: 'PUT', caminho: '/metas', escopo: 'escrita',
    descricao: 'Define a meta de vendas do mês da empresa e/ou de cada vendedor, em reais. Valor null apaga a meta. Com o ERP, grava a meta do ERP (a mesma das duas telas) e o vendedor pode ir por vendedor_id (de crm_metas) ou por responsavel_id, quando o cadastro de vendedor tem o e-mail da pessoa.',
    entrada: () => z.object({ mes: z.string().regex(/^\d{4}-\d{2}$/).describe('Mês AAAA-MM.'), empresa: z.number().min(0).max(1e12).nullable().optional().describe('Meta da empresa.'),
      vendedores: z.array(z.object({ responsavel_id: z.string().min(3).max(80).optional().describe('Id da pessoa.'), vendedor_id: z.number().int().positive().optional().describe('Vendedor do ERP (empresas com o ERP).'), meta: z.number().min(0).max(1e12).nullable().describe('Meta.') }).strict()).max(200).optional().describe('Metas por pessoa.') }).strict(),
    executar: async x => {
      const mes = mesDe(x.e.mes), pessoas = x.e.vendedores ?? []
      if (pessoas.some(v => !v.responsavel_id === !v.vendedor_id)) throw invalido('Informe responsavel_id ou vendedor_id em cada vendedor (um só).')
      const erp = await metasNoErp(x.d, x.p.orgId)
      if (erp) {
        const mapa = pessoas.some(v => v.responsavel_id) ? new Map((await erp.ler(x.p, x.e.mes)).vendedores.map(v => [v.responsavel_id, Number(v.vendedor_id)])) : new Map<string | undefined, number>()
        // Resolve todos antes de gravar, para não salvar pela metade.
        const itens = pessoas.map(v => {
          const vendedor = v.vendedor_id ?? mapa.get(v.responsavel_id)
          if (!vendedor) throw invalido('Esta pessoa não é vendedor no ERP. Cadastre o vendedor com o mesmo e-mail dela, ou use vendedor_id.')
          return [vendedor, v.meta] as [number | null, number | null]
        })
        if (x.e.empresa !== undefined) itens.unshift([null, x.e.empresa])
        for (const [vendedor, valor] of itens) await erp.salvar(x.p, x.e.mes, vendedor, valor || null)
        return { metas: itens.length, fonte: 'erp' }
      }
      if (pessoas.some(v => v.vendedor_id)) throw invalido('vendedor_id é do ERP; nesta empresa use responsavel_id.')
      return escrevendo(x, async q => {
      const itens: [string | null, number | null][] = [...(x.e.empresa !== undefined ? [[null, x.e.empresa] as [null, number | null]] : []), ...pessoas.map(v => [v.responsavel_id!, v.meta] as [string, number | null])]
      for (const [quem, valor] of itens) {
        if (valor === null) await q('DELETE FROM crm.goals WHERE workspace_id = $1 AND month = $2 AND user_id IS NOT DISTINCT FROM $3', [x.p.orgId, mes, quem])
        else await q(`INSERT INTO crm.goals (workspace_id, month, user_id, value) VALUES ($1, $2, $3, $4) ON CONFLICT (workspace_id, month, user_id) DO UPDATE SET value = excluded.value`, [x.p.orgId, mes, quem, valor])
      }
      return { metas: itens.length, fonte: 'crm' }
      })
    } }),

  op({ id: 'relatorio.vendas', ferramenta: 'crm_relatorio_vendas', grupo: 'Relatórios', titulo: 'Relatório de vendas', metodo: 'GET', caminho: '/relatorio/vendas', escopo: 'leitura',
    descricao: 'Do período: conversão por etapa do funil (quantos negócios criados chegaram a cada etapa), taxa de ganho, tempo médio até fechar, valor ganho, desempenho por vendedor (criados, ganhos, perdidos, valor, taxa, atividades concluídas) e motivos de perda.',
    entrada: () => z.object({ de: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Início (AAAA-MM-DD).'), ate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Fim (AAAA-MM-DD).'),
      funil: z.string().max(80).optional().describe('Funil (nome ou id; padrão: o primeiro).') }).strict(),
    executar: x => comoPessoa(x, async q => {
      const per = period(x.e.de, x.e.ate), ws = x.p.orgId
      const porId = x.e.funil && /^[0-9a-f-]{36}$/i.test(x.e.funil)
      const [p] = await q<{ id: string; name: string }>(`SELECT id, name FROM crm.pipelines WHERE workspace_id = $1 ${x.e.funil ? (porId ? 'AND id = $2' : 'AND lower(name) = lower($2)') : ''} ORDER BY position, created_at LIMIT 1`, x.e.funil ? [ws, x.e.funil] : [ws])
      if (!p) return { periodo: { de: per.de, ate: per.ate }, funil: null, observacao: 'Nenhum funil criado.' }
      const args = [ws, per.from, per.to, p.id]
      const etapas = await q<{ name: string; kind: string; position: number; chegaram: number }>(`
        WITH criados AS (SELECT id FROM crm.deals WHERE workspace_id = $1 AND pipeline_id = $4 AND created_at BETWEEN $2 AND $3)
        SELECT s.name, s.kind::text, s.position, (SELECT count(DISTINCT e.deal_id) FROM crm.deal_events e WHERE e.to_stage = s.id AND e.deal_id IN (SELECT id FROM criados))::int AS chegaram
        FROM crm.pipeline_stages s WHERE s.pipeline_id = $4 ORDER BY s.position`, args)
      const [t] = await q<{ criados: number; ganhos: number; perdidos: number; valor_ganho: string | null; ciclo_dias: string | null; ticket: string | null }>(`SELECT
          (SELECT count(*) FROM crm.deals WHERE workspace_id = $1 AND pipeline_id = $4 AND created_at BETWEEN $2 AND $3)::int AS criados,
          count(*) FILTER (WHERE s.kind = 'ganho')::int AS ganhos, count(*) FILTER (WHERE s.kind = 'perdido')::int AS perdidos,
          sum(d.value) FILTER (WHERE s.kind = 'ganho')::text AS valor_ganho, avg(extract(epoch FROM d.closed_at - d.created_at) / 86400) FILTER (WHERE s.kind = 'ganho')::text AS ciclo_dias,
          avg(d.value) FILTER (WHERE s.kind = 'ganho')::text AS ticket
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND d.closed_at BETWEEN $2 AND $3`, args)
      const vendedores = await q<{ owner: string | null; criados: number; ganhos: number; perdidos: number; valor: string | null; atividades: number }>(`
        SELECT o.owner, (SELECT count(*) FROM crm.deals d WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND d.created_at BETWEEN $2 AND $3 AND d.owner IS NOT DISTINCT FROM o.owner)::int AS criados,
          (SELECT count(*) FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND d.closed_at BETWEEN $2 AND $3 AND s.kind = 'ganho' AND d.owner IS NOT DISTINCT FROM o.owner)::int AS ganhos,
          (SELECT count(*) FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND d.closed_at BETWEEN $2 AND $3 AND s.kind = 'perdido' AND d.owner IS NOT DISTINCT FROM o.owner)::int AS perdidos,
          (SELECT sum(d.value) FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND d.closed_at BETWEEN $2 AND $3 AND s.kind = 'ganho' AND d.owner IS NOT DISTINCT FROM o.owner)::text AS valor,
          (SELECT count(*) FROM crm.tasks a WHERE a.workspace_id = $1 AND a.done_at BETWEEN $2 AND $3 AND a.assignee IS NOT DISTINCT FROM o.owner)::int AS atividades
        FROM (SELECT DISTINCT owner FROM crm.deals WHERE workspace_id = $1 AND pipeline_id = $4 AND (created_at BETWEEN $2 AND $3 OR closed_at BETWEEN $2 AND $3)
              UNION SELECT DISTINCT assignee FROM crm.tasks WHERE workspace_id = $1 AND done_at BETWEEN $2 AND $3) o`, args)
      const motivos = await q<{ motivo: string; n: number; valor: string | null }>(`SELECT coalesce(nullif(d.lost_reason, ''), 'Sem motivo') AS motivo, count(*)::int AS n, sum(d.value)::text AS valor
        FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id WHERE d.workspace_id = $1 AND d.pipeline_id = $4 AND s.kind = 'perdido' AND d.closed_at BETWEEN $2 AND $3 GROUP BY 1 ORDER BY 2 DESC`, args)
      const fechados = t.ganhos + t.perdidos
      const base = etapas[0]?.chegaram || t.criados
      return { periodo: { de: per.de, ate: per.ate }, funil: { id: p.id, nome: p.name },
        resumo: { negocios_criados: t.criados, ganhos: t.ganhos, perdidos: t.perdidos, taxa_de_ganho: fechados ? Math.round(t.ganhos / fechados * 1000) / 10 : undefined,
          valor_ganho: r2(t.valor_ganho), ticket_medio: t.ticket ? r2(t.ticket) : undefined, dias_ate_fechar: t.ciclo_dias ? Math.round(Number(t.ciclo_dias) * 10) / 10 : undefined },
        conversao_por_etapa: etapas.filter(e => e.kind !== 'perdido').map(e => ({ etapa: e.name, chegaram: e.chegaram, percentual: base ? Math.round(e.chegaram / base * 1000) / 10 : 0 })),
        vendedores: vendedores.map(v => ({ responsavel_id: v.owner ?? 'ninguem', negocios_criados: v.criados, ganhos: v.ganhos, perdidos: v.perdidos, valor_ganho: r2(v.valor),
          taxa_de_ganho: v.ganhos + v.perdidos ? Math.round(v.ganhos / (v.ganhos + v.perdidos) * 1000) / 10 : undefined, atividades_concluidas: v.atividades })).sort((a, b) => b.valor_ganho - a.valor_ganho),
        motivos_de_perda: motivos.map(m => ({ motivo: m.motivo, negocios: m.n, valor: r2(m.valor) })), link: `${x.origem}/crm/relatorios` }
    }) }),
]
