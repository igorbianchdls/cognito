// Formulários de lead: a empresa liga um formulário da página dela; cada lead que chega pelo webhook da Meta (ou pelo
// botão "Gerar lead de teste" no modo simulado) vira contato no CRM, com etiqueta, e dispara as jornadas com o gatilho
// "Lead de anúncio". O lead também vai para a API de Conversões (evento Lead), uma vez.
import type { Person, Query } from '@/products/crm/server/core/db'
import { UUID } from '@/products/crm/server/core/http'
import { enqueueEvent } from '@/products/automacoes/server/gatilhos'
import { MarketingError } from '../http'
import { clienteDaEmpresa, exigeEditor, papel, registrar, type AdsDeps } from './core'
import type { Lead } from './meta'

type FormRow = { id: string; workspace_id: string; meta_id: string; nome: string; pagina_id: string | null; etiqueta: string | null; ativo: boolean; criado_em: string }

export async function listarFormularios(quem: Person, d: AdsDeps) {
  await papel(quem, d.db)
  const ligados = await d.db.service<FormRow & { leads: number; ultimo: string | null }>(`SELECT f.*, (SELECT count(*)::int FROM marketing.ads_leads l WHERE l.workspace_id = f.workspace_id AND l.formulario_meta_id = f.meta_id) AS leads,
    (SELECT max(recebido_em) FROM marketing.ads_leads l WHERE l.workspace_id = f.workspace_id AND l.formulario_meta_id = f.meta_id) AS ultimo FROM marketing.ads_formularios f WHERE f.workspace_id = $1 ORDER BY f.criado_em`, [quem.orgId])
  let naMeta: { id: string; nome: string; status: string }[] = []
  let erro: string | null = null
  try {
    const { c, meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
    if (c.pagina_id) naMeta = await meta.formularios(c.pagina_id)
  } catch (e) { erro = (e as Error).message }
  const leads = await d.db.service<{ id: string; formulario_meta_id: string; contato_id: string | null; dados: Record<string, string>; status: string; erro: string | null; recebido_em: string; contato_nome: string | null }>(
    `SELECT l.id, l.formulario_meta_id, l.contato_id, l.dados, l.status, l.erro, l.recebido_em, k.name AS contato_nome FROM marketing.ads_leads l LEFT JOIN crm.contacts k ON k.id = l.contato_id
     WHERE l.workspace_id = $1 ORDER BY l.recebido_em DESC LIMIT 50`, [quem.orgId])
  return {
    formularios: ligados.map(f => ({ id: f.id, meta_id: f.meta_id, nome: f.nome, etiqueta: f.etiqueta, ativo: f.ativo, leads: f.leads, ultimo: f.ultimo })),
    disponiveis: naMeta.filter(x => !ligados.some(f => f.meta_id === x.id)), erro,
    leads: leads.map(l => ({ id: l.id, formulario: l.formulario_meta_id, contato: l.contato_id ? { id: l.contato_id, nome: l.contato_nome } : null, status: l.status, erro: l.erro, recebido_em: l.recebido_em,
      // Só nome e um sinal do contato na lista: o resto fica na ficha do CRM.
      resumo: [l.dados.full_name ?? l.dados.nome, l.dados.email ? l.dados.email.replace(/^(.).*@/, '$1•••@') : null].filter(Boolean).join(' · ') })),
  }
}

/** POST { meta_id, nome, etiqueta } liga; { id, ativo } liga/desliga; { id, etiqueta } muda a etiqueta. */
export async function salvarFormulario(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  exigeEditor(await papel(quem, d.db))
  const etiqueta = typeof e.etiqueta === 'string' ? e.etiqueta.trim().slice(0, 60) || null : undefined
  if (typeof e.id === 'string') {
    if (!UUID.test(e.id)) throw new MarketingError('Formulário inválido.')
    await d.db.service(`UPDATE marketing.ads_formularios SET ativo = coalesce($3, ativo), etiqueta = CASE WHEN $4 THEN $5 ELSE etiqueta END WHERE id = $1 AND workspace_id = $2`,
      [e.id, quem.orgId, typeof e.ativo === 'boolean' ? e.ativo : null, etiqueta !== undefined, etiqueta ?? null])
    return { ok: true }
  }
  const metaId = String(e.meta_id ?? '')
  const { c, meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
  const lista = c.pagina_id ? await meta.formularios(c.pagina_id) : []
  const f = lista.find(x => x.id === metaId)
  if (!f) throw new MarketingError('Esse formulário não está na página conectada.', 404)
  const [r] = await d.db.service<{ id: string }>(`INSERT INTO marketing.ads_formularios (workspace_id, meta_id, nome, pagina_id, etiqueta) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (workspace_id, meta_id) DO UPDATE SET ativo = true, etiqueta = EXCLUDED.etiqueta RETURNING id`, [quem.orgId, f.id, f.nome, c.pagina_id, etiqueta ?? 'Lead de anúncio'])
  await registrar(d.db.service, quem.orgId, quem.userId, 'formulario_ligado', { formulario: f.id, nome: f.nome })
  return { id: r.id }
}

const campo = (l: Lead, ...k: string[]) => { for (const x of k) { const v = l.campos[x]; if (v) return v.trim() } return '' }
function telefone(raw: string) {
  let d = raw.replace(/\D/g, '')
  if (!raw.trim().startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d
  return /^[0-9]{8,15}$/.test(d) ? '+' + d : null
}

/** Grava o lead e cria (ou acha) o contato. Idempotente pelo id do lead na Meta. */
export async function registrarLead(service: Query, ws: string, lead: Lead) {
  const [f] = await service<FormRow>('SELECT * FROM marketing.ads_formularios WHERE workspace_id = $1 AND meta_id = $2', [ws, lead.formulario])
  if (!f || !f.ativo) return { ignorado: true as const }
  const [novo] = await service<{ id: string }>(`INSERT INTO marketing.ads_leads (workspace_id, formulario_meta_id, lead_meta_id, campanha_meta_id, dados) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (lead_meta_id) DO NOTHING RETURNING id`, [ws, lead.formulario, lead.id, lead.campanha, lead.campos])
  if (!novo) return { repetido: true as const }
  try {
    const email = campo(lead, 'email').toLowerCase() || null
    const fone = campo(lead, 'phone_number', 'telefone') ? telefone(campo(lead, 'phone_number', 'telefone')) : null
    if (!email && !fone) throw new Error('Lead sem e-mail e sem telefone.')
    const nome = (campo(lead, 'full_name', 'nome') || [campo(lead, 'first_name'), campo(lead, 'last_name')].filter(Boolean).join(' ') || email || fone!).slice(0, 120)
    const origem = `Anúncio: ${f.nome}`.slice(0, 120)
    const [existe] = await service<{ id: string }>('SELECT id FROM crm.contacts WHERE workspace_id = $1 AND (lower(email) = $2 OR phone = $3) ORDER BY created_at LIMIT 1', [ws, email, fone])
    let contato: string
    if (existe) {
      contato = existe.id
      await service(`UPDATE crm.contacts SET name = CASE WHEN name = 'Sem nome' THEN $2 ELSE name END, email = coalesce(email, $3), phone = coalesce(phone, $4), source = coalesce(source, $5) WHERE id = $1`, [contato, nome, email, fone, origem])
    } else {
      const extras = Object.fromEntries(Object.entries(lead.campos).filter(([k]) => !['email', 'phone_number', 'full_name', 'first_name', 'last_name'].includes(k)).slice(0, 20).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 500)]))
      const [k] = await service<{ id: string }>('INSERT INTO crm.contacts (workspace_id, name, email, phone, fields, source) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [ws, nome, email, fone, extras, origem])
      contato = k.id
    }
    if (f.etiqueta) {
      await service('INSERT INTO crm.tags (workspace_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ws, f.etiqueta])
      await service('INSERT INTO crm.contact_tags (workspace_id, contact_id, tag_id) SELECT $1, $2, id FROM crm.tags WHERE workspace_id = $1 AND lower(name) = lower($3) ON CONFLICT DO NOTHING', [ws, contato, f.etiqueta])
    }
    await service(`UPDATE marketing.ads_leads SET contato_id = $2, status = 'no_crm' WHERE id = $1`, [novo.id, contato])
    await enqueueEvent(service, { workspaceId: ws, kind: 'lead_anuncio', contactId: contato, data: { lead_form_id: lead.formulario, formulario: f.nome, campanha: lead.campanha } })
    await service(`INSERT INTO marketing.ads_conversoes (workspace_id, origem, ref, evento) VALUES ($1, 'lead', $2, 'Lead') ON CONFLICT DO NOTHING`, [ws, lead.id])
    return { contato_id: contato, lead_id: novo.id }
  } catch (error) {
    await service(`UPDATE marketing.ads_leads SET status = 'erro', erro = $2 WHERE id = $1`, [novo.id, (error as Error).message.slice(0, 300)])
    return { erro: (error as Error).message }
  }
}

/** Webhook da Meta (campo leadgen da página): busca cada lead e registra. A assinatura é conferida na rota. */
export async function receberWebhook(service: Query, payload: unknown, send?: typeof fetch) {
  const entradas = Array.isArray((payload as { entry?: unknown })?.entry) ? (payload as { entry: { id?: string; changes?: { field?: string; value?: Record<string, unknown> }[] }[] }).entry : []
  let n = 0
  for (const en of entradas) for (const ch of en.changes ?? []) {
    if (ch.field !== 'leadgen' || !ch.value) continue
    const pagina = String(ch.value.page_id ?? en.id ?? ''), leadId = String(ch.value.leadgen_id ?? '')
    if (!pagina || !leadId) continue
    const conexoes = await service<{ workspace_id: string }>(`SELECT workspace_id FROM marketing.ads_conexoes WHERE pagina_id = $1 AND status = 'conectado' AND modo = 'real'`, [pagina])
    for (const { workspace_id } of conexoes) {
      try {
        const { meta } = await clienteDaEmpresa(service, workspace_id, send)
        const lead = await meta.lead(leadId)
        await registrarLead(service, workspace_id, { ...lead, formulario: lead.formulario || String(ch.value.form_id ?? ''), campanha: lead.campanha ?? (ch.value.campaign_id ? String(ch.value.campaign_id) : null) })
        n++
      } catch (error) { console.error(JSON.stringify({ scope: 'marketing', code: 'LEAD_FAILED', message: (error as Error).message })) }
    }
  }
  return { leads: n }
}

/** Modo simulado: um lead de exemplo no formulário escolhido, para testar o caminho até a jornada. */
export async function leadDeTeste(quem: Person, e: Record<string, unknown>, d: AdsDeps) {
  exigeEditor(await papel(quem, d.db))
  const { c, meta } = await clienteDaEmpresa(d.db.service, quem.orgId, d.send)
  if (c.modo !== 'simulado') throw new MarketingError('No modo real, use a ferramenta de teste de leads da Meta.', 409)
  const [f] = await d.db.service<FormRow>('SELECT * FROM marketing.ads_formularios WHERE workspace_id = $1 AND id = $2', [quem.orgId, UUID.test(String(e.id)) ? e.id : null])
  if (!f) throw new MarketingError('Formulário não encontrado.', 404)
  const lead = await meta.lead('sim_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16))
  const r = await registrarLead(d.db.service, quem.orgId, { ...lead, formulario: f.meta_id })
  if ('erro' in r) throw new MarketingError(r.erro ?? 'Não deu para registrar o lead.', 409)
  return r
}
