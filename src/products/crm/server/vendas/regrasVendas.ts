// Regras automáticas de vendas: quando um negócio é criado, entra numa etapa, é ganho, é perdido ou fica parado, o CRM
// cria uma atividade, troca o responsável, etiqueta o contato ou inicia uma automação (que pode mandar mensagem).
// Roda no relógio de um minuto, pelo servidor; cada regra roda uma vez por evento (crm.rule_runs) e só para eventos
// depois que ela foi criada (uma regra nova não dispara para o passado).
import { fill } from '@/products/automacoes/shared/fluxos'
import { startFlow } from '@/products/automacoes/server/motor'
import type { Query } from '../core/db'

export const GATILHOS = ['criado', 'entrou_etapa', 'ganho', 'perdido', 'parado'] as const
export type Acao =
  | { tipo: 'criar_atividade'; atividade: string; titulo: string; em_dias?: number; responsavel?: string }
  | { tipo: 'atribuir'; pessoa: string }
  | { tipo: 'etiquetar'; etiqueta: string }
  | { tipo: 'iniciar_automacao'; automacao_id: string }
type Regra = { id: string; workspace_id: string; trigger: string; pipeline_id: string | null; stage_id: string | null; days: number | null; actions: Acao[]; created_at: string }
type Negocio = { id: string; workspace_id: string; title: string; owner: string | null; contact_id: string | null; company_id: string | null; contact: string | null; value: string | null; stage: string }

async function executar(service: Query, r: Regra, d: Negocio, send?: typeof fetch) {
  const vars = { negocio: d.title, contato: d.contact ?? '', primeiro_nome: (d.contact ?? '').split(' ')[0], valor: d.value ?? '', etapa: d.stage }
  const feito: string[] = []
  for (const a of r.actions) {
    if (a.tipo === 'criar_atividade') {
      const resp = !a.responsavel || a.responsavel === 'dono' ? d.owner : a.responsavel
      await service(`INSERT INTO crm.tasks (workspace_id, kind, title, due_at, deal_id, contact_id, company_id, assignee)
        VALUES ($1, $2, $3, now() + make_interval(days => $4), $5, $6, $7, $8)`,
      [d.workspace_id, a.atividade, fill(a.titulo, vars).slice(0, 200) || 'Atividade', a.em_dias ?? 0, d.id, d.contact_id, d.company_id, resp])
      feito.push('atividade')
    } else if (a.tipo === 'atribuir') {
      await service('UPDATE crm.deals SET owner = $2 WHERE id = $1', [d.id, a.pessoa === 'ninguem' ? null : a.pessoa]); d.owner = a.pessoa === 'ninguem' ? null : a.pessoa
      feito.push('atribuir')
    } else if (a.tipo === 'etiquetar' && d.contact_id) {
      await service(`INSERT INTO crm.tags (workspace_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [d.workspace_id, a.etiqueta.slice(0, 40)])
      await service(`INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) SELECT $1, $2, id FROM crm.tags WHERE workspace_id = $1 AND lower(name) = lower($3) ON CONFLICT DO NOTHING`,
        [d.workspace_id, d.contact_id, a.etiqueta])
      feito.push('etiqueta')
    } else if (a.tipo === 'iniciar_automacao' && d.contact_id) {
      const [f] = await service<{ id: string }>(`SELECT id FROM crm.flows WHERE id = $1 AND workspace_id = $2 AND status = 'ativo'`, [a.automacao_id, d.workspace_id])
      if (!f) { feito.push('automação não está ativa'); continue }
      const [c] = await service<{ id: string }>('SELECT id FROM crm.conversations WHERE contact_id = $1 ORDER BY last_message_at DESC LIMIT 1', [d.contact_id])
      await startFlow({ service, send }, { flowId: f.id, workspaceId: d.workspace_id, contactId: d.contact_id, conversationId: c?.id ?? null, vars })
      feito.push('automação')
    }
  }
  return feito.join(', ') || 'nada a fazer'
}

const NEGOCIO_SQL = `SELECT d.id, d.workspace_id, d.title, d.owner, d.contact_id, d.company_id, k.name AS contact, d.value::text, s.name AS stage
  FROM crm.deals d JOIN crm.pipeline_stages s ON s.id = d.stage_id LEFT JOIN crm.contacts k ON k.id = d.contact_id WHERE d.id = $1`

/** Parte do relógio: eventos de etapa dos últimos 2 dias e negócios parados, ainda não tratados por cada regra. */
export async function rodarRegrasVendas(service: Query, send?: typeof fetch, limite = 200) {
  let rodadas = 0
  const pares = await service<{ rule_id: string; deal_id: string; key: string }>(`
    SELECT r.id AS rule_id, e.deal_id, 'ev:' || e.id AS key FROM crm.deal_events e
      JOIN crm.deals d ON d.id = e.deal_id JOIN crm.pipeline_stages s ON s.id = e.to_stage
      JOIN crm.deal_rules r ON r.workspace_id = e.workspace_id AND r.active AND r.created_at <= e.at
        AND (r.pipeline_id IS NULL OR r.pipeline_id = d.pipeline_id)
        AND ((r.trigger = 'criado' AND e.from_stage IS NULL) OR (r.trigger = 'entrou_etapa' AND r.stage_id = e.to_stage)
          OR (r.trigger = 'ganho' AND s.kind = 'ganho') OR (r.trigger = 'perdido' AND s.kind = 'perdido'))
    WHERE e.at > now() - interval '2 days'
      AND NOT EXISTS (SELECT 1 FROM crm.rule_runs x WHERE x.rule_id = r.id AND x.deal_id = e.deal_id AND x.key = 'ev:' || e.id)
    UNION ALL
    SELECT r.id, d.id, 'parado:' || to_char(u.ultima, 'YYYY-MM-DD"T"HH24:MI:SS') FROM crm.deal_rules r
      JOIN crm.deals d ON d.workspace_id = r.workspace_id AND (r.pipeline_id IS NULL OR r.pipeline_id = d.pipeline_id)
      JOIN crm.pipeline_stages s ON s.id = d.stage_id AND s.kind = 'aberto'
      CROSS JOIN LATERAL (SELECT greatest(d.updated_at, (SELECT max(coalesce(t.done_at, t.created_at)) FROM crm.tasks t WHERE t.deal_id = d.id)) AS ultima) u
    WHERE r.active AND r.trigger = 'parado' AND u.ultima < now() - make_interval(days => r.days)
      AND NOT EXISTS (SELECT 1 FROM crm.rule_runs x WHERE x.rule_id = r.id AND x.deal_id = d.id AND x.key = 'parado:' || to_char(u.ultima, 'YYYY-MM-DD"T"HH24:MI:SS'))
    LIMIT $1`, [limite])
  for (const par of pares) {
    // Reserva antes de executar: duas execuções ao mesmo tempo não repetem a ação.
    const [reservado] = await service<{ rule_id: string }>(`INSERT INTO crm.rule_runs (rule_id, deal_id, key, workspace_id)
      SELECT $1, $2, $3, workspace_id FROM crm.deal_rules WHERE id = $1 ON CONFLICT DO NOTHING RETURNING rule_id`, [par.rule_id, par.deal_id, par.key])
    if (!reservado) continue
    const [r] = await service<Regra>('SELECT * FROM crm.deal_rules WHERE id = $1', [par.rule_id])
    const [d] = await service<Negocio>(NEGOCIO_SQL, [par.deal_id])
    if (!r || !d) continue
    let resultado: string
    try { resultado = await executar(service, r, d, send) } catch (e) {
      resultado = 'falhou: ' + (e as Error).message.slice(0, 200)
      console.error(JSON.stringify({ scope: 'crm', code: 'DEAL_RULE_FAILED', rule: r.id, message: (e as Error).message }))
    }
    await service('UPDATE crm.rule_runs SET result = $4 WHERE rule_id = $1 AND deal_id = $2 AND key = $3', [par.rule_id, par.deal_id, par.key, resultado])
    rodadas++
  }
  return { regras_rodadas: rodadas }
}
