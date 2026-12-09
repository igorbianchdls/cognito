// Uma mensagem de marketing para um contato (bloco de jornada ou campanha), por e-mail, SMS ou WhatsApp. Antes de enviar
// confere, nesta ordem: horário permitido da empresa, consentimento do canal, limite por pessoa em 24 h e o que cada canal
// exige (e-mail com remetente e sem suspensão; SMS com provedor; WhatsApp com modelo aprovado). Tudo fica registrado em
// crm.marketing_sends, inclusive o que não foi enviado e por quê. Roda com a conexão do servidor (sem pessoa).
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { nextSendWindow } from '../shared/fluxos'
import { renderEmailHtml, renderEmailText, type EmailBlock } from '@/products/automacoes/shared/email'
import { InboxError, type Query } from '@/products/crm/server/core/db'
import { EmailError, sendEmail, sesConfig, type SesConfig } from './email'
import { contactVars, optoutToken, sendWhatsApp, type ContactRow, type Template } from './disparos'
import { SmsError, smsProvider, smsText } from './sms'
import { MetaError } from '@/products/crm/server/atendimento/meta'

export type MarketingChannel = 'email' | 'sms' | 'whatsapp'
export type MkDeps = { service: Query; send?: typeof fetch; now?: () => Date; ses?: SesConfig | null; baseUrl?: string }
export type MkSettings = { daily_limit: number; send_from: string; send_until: string; timezone: string; sms_sender: string | null }
export type SendResult = { status: 'enviado' | 'ignorado' | 'falhou'; motivo?: string; hold?: Date; sendId?: string }

export const DEFAULT_SETTINGS: MkSettings = { daily_limit: 3, send_from: '08:00', send_until: '21:00', timezone: 'America/Sao_Paulo', sms_sender: null }
const appUrl = (d: { baseUrl?: string }) => (d.baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? 'https://cognito-seven.vercel.app').replace(/\/+$/, '')

export async function marketingSettings(service: Query, workspaceId: string): Promise<MkSettings> {
  const [s] = await service<MkSettings>(`SELECT daily_limit, to_char(send_from, 'HH24:MI') AS send_from, to_char(send_until, 'HH24:MI') AS send_until, timezone, sms_sender
    FROM crm.marketing_settings WHERE workspace_id = $1`, [workspaceId])
  return s ?? DEFAULT_SETTINGS
}

// ---- Rastreio (aberturas e cliques) ----
function key() {
  const k = process.env.INBOX_CREDENTIAL_KEY
  if (!k) throw new InboxError('CREDENTIALS_UNAVAILABLE', 'Configuração do servidor incompleta.', 503)
  return k
}
const mac = (s: string, n = 22) => createHmac('sha256', key()).update(s).digest('base64url').slice(0, n)
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
export const trackToken = (sendId: string) => `${sendId}.${mac('abrir:' + sendId)}`
export function verifyTrackToken(token: string | null) {
  const [id, m] = (token ?? '').split('.')
  return id && m && /^[0-9a-f-]{36}$/i.test(id) && same(m, mac('abrir:' + id)) ? id : null
}
export const clickSignature = (sendId: string, url: string) => mac('clique:' + sendId + ':' + url)
export const clickUrl = (base: string, sendId: string, url: string) =>
  `${base}/api/marketing/e/c?t=${encodeURIComponent(trackToken(sendId))}&u=${encodeURIComponent(url)}&s=${clickSignature(sendId, url)}`
export function verifyClick(token: string | null, url: string | null, sig: string | null) {
  const id = verifyTrackToken(token)
  if (!id || !url || !sig || !/^https:\/\//.test(url)) return null
  return same(sig, clickSignature(id, url)) ? id : null
}

/** Uma mensagem de marketing para um contato. Não lança: devolve o que aconteceu (ou quando tentar de novo, em hold). */
export async function sendMarketing(d: MkDeps, o: {
  workspaceId: string; contactId: string; channel: MarketingChannel
  flowId?: string | null; runId?: string | null; nodeId?: string | null; broadcastId?: string | null; variant?: 'a' | 'b' | null
  email?: { templateId: string | null; subject?: string | null; body?: string | null }; sms?: { text: string }; whatsapp?: { channelId: string; templateId: string }
  /** Campanha com hora marcada pela pessoa: não espera o horário permitido. */
  ignoreHours?: boolean
}): Promise<SendResult> {
  const now = d.now?.() ?? new Date()
  const settings = await marketingSettings(d.service, o.workspaceId)
  if (!o.ignoreHours) {
    const hold = nextSendWindow(now, settings.send_from, settings.send_until, settings.timezone)
    if (hold) return { status: 'ignorado', motivo: 'Fora do horário permitido', hold }
  }
  const id = randomUUID()
  const log = async (status: SendResult['status'], extra: { motivo?: string; subject?: string | null; external?: string | null; message?: string | null } = {}) => {
    await d.service(`INSERT INTO crm.marketing_sends (id, workspace_id, contact_id, channel, flow_id, run_id, node_id, broadcast_id, variant, subject, status, error, external_id, message_id, sent_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [id, o.workspaceId, o.contactId, o.channel, o.flowId ?? null, o.runId ?? null, o.nodeId ?? null, o.broadcastId ?? null, o.variant ?? null, extra.subject?.slice(0, 200) ?? null,
      status, extra.motivo?.slice(0, 300) ?? null, extra.external ?? null, extra.message ?? null, now])
    return { status, motivo: extra.motivo, sendId: id }
  }
  const [c] = await d.service<ContactRow & { workspace_id: string }>('SELECT id, workspace_id, name, phone, email, source, fields FROM crm.contacts WHERE id = $1', [o.contactId])
  if (!c || c.workspace_id !== o.workspaceId) return { status: 'ignorado', motivo: 'Contato não encontrado' }
  const [out] = await d.service('SELECT 1 FROM crm.optouts WHERE contact_id = $1 AND kind = $2::crm.broadcast_kind', [c.id, o.channel])
  if (out) return log('ignorado', { motivo: 'Pediu para não receber' })
  const [{ n }] = await d.service<{ n: number }>(`SELECT count(*)::int AS n FROM crm.marketing_sends WHERE contact_id = $1 AND status IN ('enviado', 'entregue', 'lido') AND sent_at > $2::timestamptz - interval '24 hours'`, [c.id, now])
  if (n >= settings.daily_limit) return log('ignorado', { motivo: `Limite de ${settings.daily_limit} mensagem(ns) por dia` })
  const vars = contactVars(c)
  try {
    if (o.channel === 'email') {
      if (!c.email) return log('ignorado', { motivo: 'Sem e-mail' })
      const [from] = await d.service<{ from_name: string | null; from_email: string | null; reply_to: string | null; address: string | null; logo_url: string | null; brand_color: string | null; suspended_at: string | null }>(
        'SELECT from_name, from_email, reply_to, address, logo_url, brand_color, suspended_at FROM crm.email_settings WHERE workspace_id = $1', [o.workspaceId])
      if (!from?.from_email) return log('ignorado', { motivo: 'Remetente de e-mail não configurado' })
      if (from.suspended_at) return log('ignorado', { motivo: 'Envio de e-mail suspenso (devoluções ou reclamações demais)' })
      const ses = d.ses === undefined ? sesConfig() : d.ses
      if (!ses) return log('ignorado', { motivo: 'Envio de e-mail desligado no servidor' })
      let blocks: EmailBlock[], subject = o.email?.subject ?? '', preheader: string | null = null
      if (o.email?.templateId) {
        const [t] = await d.service<{ subject: string; preheader: string | null; blocks: EmailBlock[] }>('SELECT subject, preheader, blocks FROM crm.email_templates WHERE id = $1 AND workspace_id = $2', [o.email.templateId, o.workspaceId])
        if (!t) return log('ignorado', { motivo: 'Modelo de e-mail excluído' })
        blocks = t.blocks; subject ||= t.subject; preheader = t.preheader
      } else blocks = [{ id: 'b', tipo: 'texto', texto: o.email?.body ?? '' }]
      const fill = (s: string) => s.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_, k: string) => { const v = vars[k.toLowerCase()]; return v == null ? '' : String(v) })
      subject = fill(subject).replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
      if (!subject) return log('ignorado', { motivo: 'E-mail sem assunto' })
      const base = appUrl(d), unsubscribeUrl = `${base}/api/crm/sair?t=${optoutToken(c.id)}`, brand = { ...from }
      const name = (from.from_name ?? '').replace(/["\r\n<>]/g, '').trim()
      const external = await sendEmail(d.send ?? fetch, ses, {
        from: name ? `"${name}" <${from.from_email}>` : from.from_email, to: c.email, replyTo: from.reply_to, subject, unsubscribeUrl,
        html: renderEmailHtml(blocks, { vars, brand, unsubscribeUrl, preheader, trackLink: u => clickUrl(base, id, u), openPixelUrl: `${base}/api/marketing/e/a?t=${encodeURIComponent(trackToken(id))}` }),
        text: renderEmailText(blocks, { vars, brand, unsubscribeUrl }),
      })
      return log('enviado', { subject, external })
    }
    if (o.channel === 'sms') {
      if (!c.phone) return log('ignorado', { motivo: 'Sem telefone' })
      const provider = smsProvider()
      if (!provider) return log('ignorado', { motivo: 'Aguardando provedor de SMS' })
      const text = smsText(fill2(o.sms?.text ?? '', vars), settings.sms_sender)
      const r = await provider.send(c.phone, text, settings.sms_sender)
      return log('enviado', { external: r.id })
    }
    const [t] = await d.service<Template & { workspace_id: string }>('SELECT * FROM crm.wa_templates WHERE id = $1', [o.whatsapp?.templateId])
    if (!t || t.workspace_id !== o.workspaceId || t.channel_id !== o.whatsapp?.channelId) return log('ignorado', { motivo: 'Modelo do WhatsApp não encontrado' })
    if (t.status !== 'aprovado') return log('ignorado', { motivo: 'Modelo do WhatsApp não aprovado' })
    if (!c.phone) {
      const [idn] = await d.service('SELECT 1 FROM crm.contact_identities WHERE contact_id = $1 AND channel_id = $2', [c.id, t.channel_id])
      if (!idn) return log('ignorado', { motivo: 'Sem telefone' })
    }
    const r = await sendWhatsApp(d, { workspace_id: o.workspaceId, channel_id: t.channel_id }, t, c)
    return log('enviado', { external: r.externalId, message: r.messageId })
  } catch (error) {
    const known = error instanceof InboxError || error instanceof EmailError || error instanceof SmsError || error instanceof MetaError
    if (!known) console.error(JSON.stringify({ scope: 'marketing', code: 'MARKETING_SEND_FAILED', channel: o.channel, message: (error as Error).message }))
    return log('falhou', { motivo: known ? (error as Error).message : 'Falha inesperada ao enviar.', message: (error as { messageId?: string }).messageId ?? null })
  }
}
const fill2 = (s: string, vars: Record<string, unknown>) => s.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_, k: string) => { const v = vars[k.toLowerCase()]; return v == null ? '' : String(v) })

/** Devoluções e reclamações demais nos últimos 7 dias suspendem o e-mail da empresa (protege o domínio e o SES). */
export async function checkEmailHealth(service: Query, workspaceId: string) {
  const [r] = await service<{ total: number; bounced: number; complained: number }>(`SELECT count(*)::int AS total, count(bounced_at)::int AS bounced, count(complained_at)::int AS complained
    FROM crm.marketing_sends WHERE workspace_id = $1 AND channel = 'email' AND status <> 'ignorado' AND sent_at > now() - interval '7 days'`, [workspaceId])
  if (!r || r.total < 100) return null
  const reason = r.bounced / r.total > 0.05 ? `Devoluções em ${(100 * r.bounced / r.total).toFixed(1)}% dos e-mails (limite 5%).`
    : r.complained / r.total > 0.001 ? `Reclamações de spam em ${(100 * r.complained / r.total).toFixed(2)}% dos e-mails (limite 0,1%).` : null
  if (reason) await service('UPDATE crm.email_settings SET suspended_at = coalesce(suspended_at, now()), suspended_reason = $2 WHERE workspace_id = $1', [workspaceId, reason])
  return reason
}

/** Consentimento: sair ou voltar de um canal, com histórico. */
export async function setConsent(service: Query, o: { workspaceId: string; contactId: string; channel: 'email' | 'sms' | 'whatsapp' | 'instagram'; allow: boolean; source: string }) {
  if (o.allow) {
    const rows = await service('DELETE FROM crm.optouts WHERE contact_id = $1 AND kind = $2::crm.broadcast_kind RETURNING 1', [o.contactId, o.channel])
    if (!rows.length) return false
  } else {
    const rows = await service(`INSERT INTO crm.optouts (workspace_id, contact_id, kind, reason) VALUES ($1, $2, $3::crm.broadcast_kind, $4) ON CONFLICT (contact_id, kind) DO NOTHING RETURNING 1`,
      [o.workspaceId, o.contactId, o.channel, o.source.slice(0, 200)])
    if (!rows.length) return false
    if (o.channel === 'email') await service(`UPDATE crm.marketing_sends SET unsubscribed_at = now() WHERE id = (SELECT id FROM crm.marketing_sends WHERE contact_id = $1 AND channel = 'email' ORDER BY sent_at DESC LIMIT 1)`, [o.contactId])
  }
  await service('INSERT INTO crm.consent_events (workspace_id, contact_id, channel, action, source) VALUES ($1, $2, $3::crm.broadcast_kind, $4, $5)',
    [o.workspaceId, o.contactId, o.channel, o.allow ? 'voltou' : 'saiu', o.source.slice(0, 120)])
  return true
}
