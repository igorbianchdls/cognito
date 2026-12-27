// What arrives from the Meta webhook (or the test channel) becomes contacts, conversations and messages.
// Runs with the service connection: the webhook has no person, the channel's external id says which company it is.
import { randomUUID } from 'node:crypto'
import { safeName } from '@/products/mcpcore/domains/workspace/server/media'
import { previewOf, type ChannelKind, type Provider } from '../../shared/rules'
import type { Query } from '../core/db'
import type { CommentEvent, InboundMessage, MetaEvent, StatusUpdate } from './meta'
import { onComment, onInbound } from '@/products/crm/server/automacoes/motor'
import { handleOptOutWord } from '@/products/crm/server/automacoes/disparos'
import { handleRating, routeConversation } from './teams'

type Channel = { id: string; workspace_id: string; kind: ChannelKind; provider: Provider }
export type StoredMedia = { path: string; mime: string; name: string | null }
export type IngestDeps = {
  service: Query
  /** Downloads and stores an attachment under the company folder; null when it can't (the message still goes in). */
  storeMedia?: (channel: Channel & { external_id: string }, message: InboundMessage, path: (name: string) => string) => Promise<StoredMedia | null>
  /** Automations run for each new customer message and comment (false turns them off, e.g. in tests). */
  automations?: false | { send?: typeof fetch }
}
export type IngestResult = { messages: number; statuses: number; ignored: number }

const ORDER = ['enviando', 'enviada', 'entregue', 'lida', 'falhou']

export async function ingest(events: MetaEvent[], deps: IngestDeps): Promise<IngestResult> {
  const result: IngestResult = { messages: 0, statuses: 0, ignored: 0 }
  const channels = new Map<string, (Channel & { external_id: string }) | null>()
  for (const event of events) {
    const key = `${event.channelKind}:${event.channelId}`
    if (!channels.has(key)) {
      const [row] = await deps.service<Channel & { external_id: string }>(
        `SELECT id, workspace_id, kind, provider, external_id FROM crm.channels WHERE kind = $1 AND external_id = $2 AND status <> 'desconectado'`, [event.channelKind, event.channelId])
      channels.set(key, row ?? null)
    }
    const channel = channels.get(key)
    if (!channel) { result.ignored++; continue }
    if (event.type === 'status') result.statuses += await applyStatus(deps.service, channel, event)
    else if (event.type === 'comment') { if (await addComment(deps, channel, event)) result.messages++; else result.ignored++ }
    else if (await addMessage(deps, channel, event)) result.messages++
    else result.ignored++
  }
  return result
}

async function applyStatus(service: Query, channel: Channel, s: StatusUpdate) {
  // Statuses only move forward (a late "delivered" never undoes "read"); failure can come after "sent".
  const rows = await service(`UPDATE crm.messages m SET status = $3::crm.message_status, error = coalesce($4, m.error)
    FROM crm.conversations c WHERE c.id = m.conversation_id AND c.channel_id = $1 AND m.external_id = $2
      AND array_position($5::text[], m.status::text) < array_position($5::text[], $3) RETURNING m.id`, [channel.id, s.messageId, s.status, s.error ?? null, ORDER])
  return rows.length
}

/** O mesmo celular do Brasil com e sem o nono dígito (o WhatsApp às vezes manda sem): +55 DD 9XXXX-XXXX = +55 DD XXXX-XXXX. */
export function phoneVariants(phone: string) {
  const m = /^\+55(\d{2})(\d{8,9})$/.exec(phone)
  if (!m) return [phone]
  const [, ddd, n] = m
  return n.length === 9 && n.startsWith('9') ? [phone, `+55${ddd}${n.slice(1)}`] : n.length === 8 && /^[6-9]/.test(n) ? [phone, `+55${ddd}9${n}`] : [phone]
}

async function contactFor(service: Query, channel: Channel, m: { contactId: string; contactName?: string; username?: string }) {
  const [known] = await service<{ contact_id: string; name: string }>(`SELECT i.contact_id, c.name FROM crm.contact_identities i JOIN crm.contacts c ON c.id = i.contact_id
    WHERE i.channel_id = $1 AND i.external_id = $2`, [channel.id, m.contactId])
  if (known) {
    if (m.contactName && known.name === 'Sem nome') await service('UPDATE crm.contacts SET name = $2 WHERE id = $1', [known.contact_id, m.contactName.slice(0, 120)])
    return known.contact_id
  }
  // The same phone already in the company (typed in, or from another number) is the same person.
  const phone = channel.kind === 'whatsapp' && /^[0-9]{8,15}$/.test(m.contactId) ? '+' + m.contactId : null
  const byPhone = phone ? await service<{ id: string }>('SELECT id FROM crm.contacts WHERE workspace_id = $1 AND phone = ANY($2) ORDER BY created_at LIMIT 1', [channel.workspace_id, phoneVariants(phone)]) : []
  let contactId = byPhone[0]?.id
  let createdHere = false
  if (!contactId) {
    const name = (m.contactName || (m.username ? '@' + m.username : null) || phone || 'Sem nome').slice(0, 120)
    const [created] = await service<{ id: string }>('INSERT INTO crm.contacts (workspace_id, name, phone) VALUES ($1, $2, $3) RETURNING id', [channel.workspace_id, name, phone])
    contactId = created.id
    createdHere = true
  }
  const inserted = await service<{ contact_id: string }>(`INSERT INTO crm.contact_identities (workspace_id, contact_id, channel_id, external_id, username) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (channel_id, external_id) DO NOTHING RETURNING contact_id`, [channel.workspace_id, contactId, channel.id, m.contactId, m.username ?? null])
  if (inserted[0]) return contactId!
  // Another delivery created it at the same time: use that one (and drop the contact this one had just created).
  if (createdHere) await service('DELETE FROM crm.contacts WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM crm.contact_identities WHERE contact_id = $1)', [contactId])
  const [winner] = await service<{ contact_id: string }>('SELECT contact_id FROM crm.contact_identities WHERE channel_id = $1 AND external_id = $2', [channel.id, m.contactId])
  return winner.contact_id
}

/**
 * The conversation of this contact on this channel, created if needed. A new one starts with the message's time and
 * preview (the "conversa.criada" webhook shows them); the unread counter only moves in `countMessage`.
 */
async function conversationFor(service: Query, channel: Channel, contactId: string, m: { at: Date; preview: string; opensWindow: boolean }) {
  const [created] = await service<{ id: string }>(`INSERT INTO crm.conversations (workspace_id, channel_id, contact_id, last_message_at, last_inbound_at, last_preview, unread)
    VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN $4::timestamptz END, $6, 0) ON CONFLICT (channel_id, contact_id) DO NOTHING RETURNING id`,
  [channel.workspace_id, channel.id, contactId, m.at, m.opensWindow, m.preview])
  if (created) return { id: created.id, created: true }
  const [existing] = await service<{ id: string }>('SELECT id FROM crm.conversations WHERE channel_id = $1 AND contact_id = $2', [channel.id, contactId])
  return { id: existing.id, created: false }
}

/**
 * A message was really stored (not a repeated delivery): the conversation's counters follow. The preview only changes
 * for a message at least as recent as the last one (Meta can deliver out of order). A customer message counts as
 * unread and reopens a closed conversation; `opensWindow` (the 24-hour window) is false for comments.
 */
async function countMessage(service: Query, conversationId: string, m: { at: Date; preview: string; inbound: boolean; opensWindow: boolean; reopens: boolean }) {
  await service(`UPDATE crm.conversations SET
      last_message_at = greatest(last_message_at, $2::timestamptz),
      last_inbound_at = CASE WHEN $4::boolean THEN greatest(last_inbound_at, $2::timestamptz) ELSE last_inbound_at END,
      last_preview = CASE WHEN $2::timestamptz >= last_message_at THEN $5 ELSE last_preview END,
      unread = CASE WHEN $3::boolean THEN unread + 1 ELSE unread END,
      status = CASE WHEN $6::boolean AND status = 'fechada' THEN 'aberta' ELSE status END
    WHERE id = $1`, [conversationId, m.at, m.inbound, m.inbound && m.opensWindow, m.preview, m.inbound && m.reopens])
}

/**
 * Por QR Code, o que o Otto envia volta como aviso, às vezes antes de a resposta do envio dizer o id: é a mesma
 * mensagem, não uma nova escrita no celular.
 */
async function adoptOwn(service: Query, conversationId: string, m: InboundMessage) {
  const rows = await service(`UPDATE crm.messages SET external_id = $2 WHERE id = (SELECT id FROM crm.messages WHERE conversation_id = $1 AND direction = 'saida'
      AND status = 'enviando' AND external_id IS NULL AND kind = $3 AND created_at > now() - interval '2 minutes' AND starts_with(coalesce($4, ''), coalesce(body, ''))
      ORDER BY created_at LIMIT 1) RETURNING id`, [conversationId, m.messageId, m.kind, m.text])
  return rows.length > 0
}

/** Depois de uma queda chegam juntas as mensagens perdidas: entram na conversa, mas o robô não responde atrasado. */
const ATRASADA_MS = 15 * 60 * 1000

async function addMessage(deps: IngestDeps, channel: Channel & { external_id: string }, m: InboundMessage) {
  const { service } = deps
  // Meta delivers at least once: the same message id is stored once (our own sends come back as echoes too).
  const [seen] = await service(`SELECT 1 FROM crm.messages x JOIN crm.conversations c ON c.id = x.conversation_id WHERE c.channel_id = $1 AND x.external_id = $2`, [channel.id, m.messageId])
  if (seen) return false
  const contactId = await contactFor(service, channel, m)
  const inbound = m.direction === 'entrada', preview = previewOf(m.kind, m.text)
  const conversation = await conversationFor(service, channel, contactId, { at: m.at, preview, opensWindow: inbound })
  if (channel.provider === 'evolution' && !inbound && await adoptOwn(service, conversation.id, m)) return false
  // The message goes in first: if another delivery of it got here at the same time, only one of them goes on.
  const [stored] = await service<{ id: string }>(`INSERT INTO crm.messages (workspace_id, conversation_id, direction, kind, body, media_mime, media_name, external_id, status, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING RETURNING id`,
  [channel.workspace_id, conversation.id, m.direction, m.kind, m.text, m.media?.mime ?? null, m.media?.name ?? null, m.messageId, inbound ? 'recebida' : 'enviada', m.at])
  if (!stored) return false
  await countMessage(service, conversation.id, { at: m.at, preview, inbound, opensWindow: true, reopens: true })
  if (m.media && deps.storeMedia) {
    const media = await deps.storeMedia(channel, m, name => `${channel.workspace_id}/crm/${randomUUID()}/${safeName(name)}`).catch(error => {
      console.error(JSON.stringify({ scope: 'crm', code: 'MEDIA_FAILED', channel: channel.id, message: (error as Error).message }))
      return null
    })
    if (media) await service('UPDATE crm.messages SET media_path = $2, media_mime = $3, media_name = $4 WHERE id = $1', [stored.id, media.path, media.mime, media.name ?? m.media.name ?? null])
  }
  if (!inbound || deps.automations === false) return true
  if (channel.provider === 'evolution' && Date.now() - m.at.getTime() > ATRASADA_MS) {
    await routeConversation(service, conversation.id).catch(() => undefined)
    return true
  }
  const automation = { service, send: deps.automations?.send }
  // SAIR / VOLTAR first: answered here, and the conversation neither goes to a person nor to the automations.
  if (m.text && await handleOptOutWord(automation, { workspaceId: channel.workspace_id, contactId, conversationId: conversation.id, channelKind: channel.kind, text: m.text }).catch(() => false)) return true
  // A 1-5 answer to the rating question closes the matter here; otherwise the conversation goes to its team.
  if (m.text && await handleRating(automation, { conversationId: conversation.id, contactId, text: m.text }).catch(() => false)) return true
  await routeConversation(service, conversation.id).catch(error => console.error(JSON.stringify({ scope: 'crm', code: 'ROUTING_FAILED', message: (error as Error).message })))
  await onInbound(automation, { workspaceId: channel.workspace_id, channelId: channel.id, contactId, conversationId: conversation.id,
    text: m.text ?? '', isNew: conversation.created, ref: m.ref, story: m.story }).catch(error =>
    console.error(JSON.stringify({ scope: 'crm', code: 'AUTOMATION_FAILED', message: (error as Error).message })))
  return true
}

/**
 * A comment on a post: kept in the person's conversation (it does not open the 24-hour window) and handed to the
 * comment automations, which may answer in private.
 */
async function addComment(deps: IngestDeps, channel: Channel & { external_id: string }, c: CommentEvent) {
  const { service } = deps
  const [seen] = await service(`SELECT 1 FROM crm.messages x JOIN crm.conversations k ON k.id = x.conversation_id WHERE k.channel_id = $1 AND x.external_id = $2`, [channel.id, 'comment.' + c.commentId])
  if (seen) return false
  const contactId = await contactFor(service, channel, { contactId: c.contactId, username: c.username })
  const preview = previewOf('outro', `Comentou: ${c.text}`)
  const conversation = await conversationFor(service, channel, contactId, { at: c.at, preview, opensWindow: false })
  const [stored] = await service<{ id: string }>(`INSERT INTO crm.messages (workspace_id, conversation_id, direction, kind, body, external_id, status, created_at)
    VALUES ($1, $2, 'entrada', 'outro', $3, $4, 'recebida', $5) ON CONFLICT DO NOTHING RETURNING id`, [channel.workspace_id, conversation.id, `Comentou no post: "${c.text.slice(0, 1000)}"`, 'comment.' + c.commentId, c.at])
  if (!stored) return false
  await countMessage(service, conversation.id, { at: c.at, preview, inbound: true, opensWindow: false, reopens: false })
  if (deps.automations !== false) {
    await onComment({ service, send: deps.automations?.send }, { workspaceId: channel.workspace_id, channelId: channel.id, channelKind: channel.kind, contactId,
      conversationId: conversation.id, commentId: c.commentId, postId: c.postId, text: c.text }).catch(error =>
      console.error(JSON.stringify({ scope: 'crm', code: 'AUTOMATION_FAILED', message: (error as Error).message })))
  }
  return true
}
