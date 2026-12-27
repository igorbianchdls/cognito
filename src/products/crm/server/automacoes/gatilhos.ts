// Gatilhos de marketing das jornadas, rodados pelo relógio (tick) a cada minuto:
// - fila crm.automation_events: etiqueta colocada, formulário enviado, contato novo, compra no ERP, lead de anúncio;
// - "Entrou no público": quem passou a fazer parte de um segmento (uma vez por contato);
// - "Data do contato": aniversário e outras datas guardadas em campos (uma vez por ano);
// - vendas confirmadas no ERP viram acontecimentos "erp_compra" do contato ligado ao cliente.
// Jornadas de marketing não interrompem a conversa em andamento do contato (startFlow com exclusive: false).
import { localParts, type TriggerKind } from '../../shared/fluxos'
import { parseRules } from '@/products/crm/shared/segments'
import { InboxError, requireWriter, type Db, type Person, type Query } from '@/products/crm/server/core/db'
import { startFlow, type EngineDeps } from './motor'
import { compileSegment } from '@/products/crm/server/contatos/segments'
import { marketingSettings } from './envio'
import { UUID } from '@/products/crm/server/core/http'

type Trigger = { id: string; flow_id: string; workspace_id: string; kind: TriggerKind; config: Record<string, unknown> }
type QueuedEvent = { id: string; workspace_id: string; kind: string; contact_id: string; data: Record<string, unknown> }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

async function activeTriggers(service: Query, kinds: string[], workspaceId?: string) {
  return service<Trigger>(`SELECT t.id, t.flow_id, t.workspace_id, t.kind, t.config FROM crm.triggers t JOIN crm.flows f ON f.id = t.flow_id
    WHERE t.active AND f.status = 'ativo' AND t.kind::text = ANY($1::text[]) AND ($2::text IS NULL OR t.workspace_id = $2) ORDER BY t.created_at LIMIT 500`, [kinds, workspaceId ?? null])
}

async function conversationOf(service: Query, contactId: string) {
  const [c] = await service<{ id: string }>('SELECT id FROM crm.conversations WHERE contact_id = $1 ORDER BY last_inbound_at DESC NULLS LAST LIMIT 1', [contactId])
  return c?.id ?? null
}

/** Uma vez por gatilho, contato e chave; devolve false se já tinha entrado. */
async function enterOnce(service: Query, triggerId: string, contactId: string, key = '') {
  return (await service('INSERT INTO crm.trigger_entries (trigger_id, contact_id, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1', [triggerId, contactId, key])).length > 0
}

/** O acontecimento combina com a configuração do gatilho? */
export function eventMatches(t: Pick<Trigger, 'kind' | 'config'>, e: Pick<QueuedEvent, 'kind' | 'data'>) {
  const c = t.config, x = e.data
  switch (e.kind) {
    case 'etiqueta': return !!c.etiqueta && c.etiqueta === x.tag_id
    case 'formulario': return !c.formulario || c.formulario === x.form_id
    case 'cliente_novo': return !c.origem || norm(String(x.origem ?? '')).includes(norm(String(c.origem)))
    case 'erp_compra': return !c.valor_minimo || Number(x.total ?? 0) >= Number(c.valor_minimo)
    case 'lead_anuncio': return !c.formulario || c.formulario === x.lead_form_id
    case 'carrinho_abandonado': return !c.produto || norm(String(x.produto ?? '')).includes(norm(String(c.produto)))
    default: return false
  }
}

/** Coloca um acontecimento na fila (formulário, lead de anúncio, compra do ERP). */
export async function enqueueEvent(service: Query, e: { workspaceId: string; kind: QueuedEvent['kind']; contactId: string; data?: Record<string, unknown> }) {
  const [has] = await service(`SELECT 1 FROM crm.triggers WHERE workspace_id = $1 AND active AND kind::text = $2 LIMIT 1`, [e.workspaceId, e.kind])
  if (!has) return false
  await service('INSERT INTO crm.automation_events (workspace_id, kind, contact_id, data) VALUES ($1, $2, $3, $4)', [e.workspaceId, e.kind, e.contactId, e.data ?? {}])
  return true
}

/** Consome a fila em lotes. */
export async function processEvents(d: EngineDeps, limit = 200) {
  const events = await d.service<QueuedEvent>(`UPDATE crm.automation_events SET processed_at = now() WHERE id IN (
    SELECT id FROM crm.automation_events WHERE processed_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED) RETURNING id::text, workspace_id, kind, contact_id, data`, [limit])
  let started = 0
  const cache = new Map<string, Trigger[]>()
  for (const e of events) {
    const k = e.workspace_id + ':' + e.kind
    if (!cache.has(k)) cache.set(k, await activeTriggers(d.service, [e.kind], e.workspace_id))
    for (const t of cache.get(k)!) {
      if (!eventMatches(t, e)) continue
      // Compra do ERP: a mesma venda nunca inicia duas vezes.
      if (e.kind === 'erp_compra' && !(await enterOnce(d.service, t.id, e.contact_id, 'venda:' + String(e.data.venda_id ?? '')))) continue
      const run = await startFlow(d, { flowId: t.flow_id, workspaceId: e.workspace_id, contactId: e.contact_id, conversationId: await conversationOf(d.service, e.contact_id), vars: { ...e.data, gatilho: e.kind }, exclusive: false })
      if (run) started++
    }
  }
  return { eventos: events.length, iniciadas: started }
}

/** "Entrou no público": quem entrou no segmento desde a última volta. Na primeira volta, quem já estava só é marcado
 * (a não ser que o gatilho peça "incluir quem já está"). */
export async function processSegmentTriggers(d: EngineDeps, perTrigger = 200) {
  let started = 0
  for (const t of await activeTriggers(d.service, ['segmento'])) {
    if (typeof t.config.segmento !== 'string' || !UUID.test(t.config.segmento)) continue
    const [seg] = await d.service<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [t.config.segmento, t.workspace_id])
    if (!seg) continue
    let rules
    try { rules = parseRules(seg.rules) } catch { continue }
    const params: unknown[] = [t.workspace_id, t.id]
    const where = compileSegment(rules, params)
    const fresh = await d.service<{ id: string }>(`SELECT c.id FROM crm.contacts c WHERE c.workspace_id = $1 AND ${where}
      AND NOT EXISTS (SELECT 1 FROM crm.trigger_entries e WHERE e.trigger_id = $2 AND e.contact_id = c.id) ORDER BY c.created_at LIMIT ${perTrigger}`, params)
    if (!t.config.preparado && !t.config.incluir_atuais) {
      // Primeira volta: só marca quem já está.
      const p2: unknown[] = [t.workspace_id]
      const all = await d.service<{ id: string }>(`SELECT c.id FROM crm.contacts c WHERE c.workspace_id = $1 AND ${compileSegment(rules, p2)}`, p2)
      for (let i = 0; i < all.length; i += 1000) await d.service(`INSERT INTO crm.trigger_entries (trigger_id, contact_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [t.id, all.slice(i, i + 1000).map(x => x.id)])
      await d.service(`UPDATE crm.triggers SET config = config || '{"preparado": true}' WHERE id = $1`, [t.id])
      continue
    }
    if (!t.config.preparado) await d.service(`UPDATE crm.triggers SET config = config || '{"preparado": true}' WHERE id = $1`, [t.id])
    for (const c of fresh) {
      if (!(await enterOnce(d.service, t.id, c.id))) continue
      if (await startFlow(d, { flowId: t.flow_id, workspaceId: t.workspace_id, contactId: c.id, conversationId: await conversationOf(d.service, c.id), vars: { gatilho: 'segmento' }, exclusive: false })) started++
    }
  }
  return { iniciadas: started }
}

/** "Data do contato": no dia (mês e dia) da data guardada no campo, a partir da hora escolhida; uma vez por ano. */
export async function processDateTriggers(d: EngineDeps, perTrigger = 300) {
  let started = 0
  const now = d.now?.() ?? new Date()
  for (const t of await activeTriggers(d.service, ['data'])) {
    const campo = String(t.config.campo ?? '')
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(campo)) continue
    const s = await marketingSettings(d.service, t.workspace_id)
    const local = localParts(now, s.timezone)
    const hora = /^\d{2}:\d{2}$/.test(String(t.config.hora ?? '')) ? String(t.config.hora) : '09:00'
    const [h, m] = hora.split(':').map(Number)
    if (local.minute < h * 60 + m) continue
    const mmdd = local.date.slice(5), year = local.date.slice(0, 4)
    const rows = await d.service<{ id: string }>(`SELECT c.id FROM crm.contacts c WHERE c.workspace_id = $1 AND (
        substring(c.fields ->> $2 from '^\\d{4}-(\\d{2}-\\d{2})') = $3
        OR (substring(c.fields ->> $2 from '^\\d{2}/(\\d{2})/\\d{4}$') || '-' || substring(c.fields ->> $2 from '^(\\d{2})/')) = $3)
      AND NOT EXISTS (SELECT 1 FROM crm.trigger_entries e WHERE e.trigger_id = $4 AND e.contact_id = c.id AND e.key = $5) LIMIT ${perTrigger}`,
    [t.workspace_id, campo, mmdd, t.id, year])
    for (const c of rows) {
      if (!(await enterOnce(d.service, t.id, c.id, year))) continue
      if (await startFlow(d, { flowId: t.flow_id, workspaceId: t.workspace_id, contactId: c.id, conversationId: await conversationOf(d.service, c.id), vars: { gatilho: 'data' }, exclusive: false })) started++
    }
  }
  return { iniciadas: started }
}

/** Vendas confirmadas no ERP desde a última volta → acontecimento "erp_compra" do contato ligado ao cliente. */
export async function pollErpSales(service: Query) {
  const [reg] = await service<{ ok: boolean }>(`SELECT to_regclass('erp.vendas') IS NOT NULL AND to_regclass('shared.empresas') IS NOT NULL AS ok`)
  if (!reg?.ok) return { vendas: 0 }
  const workspaces = await service<{ workspace_id: string }>(`SELECT DISTINCT t.workspace_id FROM crm.triggers t JOIN crm.flows f ON f.id = t.flow_id
    WHERE t.active AND f.status = 'ativo' AND t.kind::text = 'erp_compra' LIMIT 200`)
  let n = 0
  for (const { workspace_id } of workspaces) {
    await service('INSERT INTO crm.erp_cursor (workspace_id) VALUES ($1) ON CONFLICT DO NOTHING', [workspace_id])
    const [cur] = await service<{ last_seen: string }>('SELECT last_seen FROM crm.erp_cursor WHERE workspace_id = $1', [workspace_id])
    const sales = await service<{ id: string; total: string; numero: string; contact_id: string; atualizado_em: string }>(`SELECT v.id::text, v.total::text, v.numero, k.id AS contact_id, v.atualizado_em
      FROM erp.vendas v JOIN shared.empresas e ON e.id = v.empresa_id JOIN crm.contacts k ON k.workspace_id = e.clerk_organization_id AND k.erp_cliente_id = v.cliente_id
      WHERE e.clerk_organization_id = $1 AND v.status IN ('confirmada', 'atendida', 'faturada', 'concluida') AND v.excluido_em IS NULL AND v.atualizado_em > $2
      ORDER BY v.atualizado_em LIMIT 500`, [workspace_id, cur.last_seen])
    for (const s of sales) {
      await service('INSERT INTO crm.automation_events (workspace_id, kind, contact_id, data) VALUES ($1, $2, $3, $4)',
        [workspace_id, 'erp_compra', s.contact_id, { venda_id: s.id, numero: s.numero, total: Number(s.total) }])
      n++
    }
    if (sales.length) await service('UPDATE crm.erp_cursor SET last_seen = $2 WHERE workspace_id = $1', [workspace_id, sales[sales.length - 1].atualizado_em])
  }
  return { vendas: n }
}

/** A parte do relógio: tudo acima, sem uma parte travar as outras. */
export async function runMarketingTriggers(d: EngineDeps) {
  const out: Record<string, unknown> = {}
  for (const [name, fn] of [['erp', () => pollErpSales(d.service)], ['fila', () => processEvents(d)], ['publicos', () => processSegmentTriggers(d)], ['datas', () => processDateTriggers(d)]] as const) {
    try { out[name] = await fn() } catch (error) {
      out[name] = { erro: true }
      console.error(JSON.stringify({ scope: 'marketing', code: 'TRIGGERS_FAILED', part: name, message: (error as Error).message }))
    }
  }
  return out
}

/** Início manual (duas etapas): a prévia diz quantos entram; a confirmação inicia. */
export async function manualStart(who: Person, input: Record<string, unknown>, db: Db, d: EngineDeps) {
  const flowId = String(input.jornada_id ?? '')
  if (!UUID.test(flowId)) throw new InboxError('INVALID', 'Jornada inválida.')
  const { flow, contacts } = await db.asPerson(who, async q => {
    await requireWriter(q, who.orgId)
    const [f] = await q<{ id: string; name: string; status: string }>('SELECT id, name, status FROM crm.flows WHERE id = $1 AND workspace_id = $2', [flowId, who.orgId])
    if (!f) throw new InboxError('NOT_FOUND', 'Jornada não encontrada.', 404)
    let ids: string[] = []
    if (typeof input.contato_id === 'string' && UUID.test(input.contato_id)) ids = (await q<{ id: string }>('SELECT id FROM crm.contacts WHERE id = $1 AND workspace_id = $2', [input.contato_id, who.orgId])).map(x => x.id)
    else if (typeof input.segmento_id === 'string' && UUID.test(input.segmento_id)) {
      const [s] = await q<{ rules: unknown }>('SELECT rules FROM crm.segments WHERE id = $1 AND workspace_id = $2', [input.segmento_id, who.orgId])
      if (!s) throw new InboxError('NOT_FOUND', 'Público não encontrado.', 404)
      const params: unknown[] = [who.orgId]
      ids = (await q<{ id: string }>(`SELECT c.id FROM crm.contacts c WHERE c.workspace_id = $1 AND ${compileSegment(parseRules(s.rules), params)} LIMIT 5001`, params)).map(x => x.id)
    } else throw new InboxError('INVALID', 'Escolha um contato ou um público.')
    return { flow: f, contacts: ids }
  })
  if (contacts.length > 5000) throw new InboxError('TOO_MANY', 'Mais de 5.000 contatos: use o gatilho "Entrou no público".', 400)
  if (input.confirmar !== true) return { previa: true, jornada: flow.name, situacao: flow.status, contatos: contacts.length, aviso: flow.status !== 'ativo' ? 'Publique e ative a jornada antes de iniciar.' : null }
  if (flow.status !== 'ativo') throw new InboxError('INVALID_STATE', 'Publique e ative a jornada antes de iniciar.', 409)
  if (Number(input.contatos_previstos) !== contacts.length) throw new InboxError('STALE', 'O número de contatos mudou desde a prévia. Veja a prévia de novo.', 409)
  let started = 0
  for (const id of contacts) if (await startFlow(d, { flowId, workspaceId: who.orgId, contactId: id, conversationId: await conversationOf(d.service, id), vars: { gatilho: 'manual', iniciado_por: who.userId }, exclusive: false })) started++
  return { previa: false, iniciadas: started, ja_estavam: contacts.length - started }
}
