// Sending a message in a conversation, for people (reply) and for automations and broadcasts (no person): the same
// checks (channel on, recipient known, 24-hour window), one row in messages, then Meta (or the test channel).
import { randomUUID } from 'node:crypto'
import { canReply, MAX_TEXT, previewOf, windowOpen, type ChannelKind, type Provider } from '../../shared/rules'
import { InboxError, type Query } from '../core/db'
import { unseal } from '../core/crypto'
import { enviarArquivo, enviarTexto } from './evolution'
import { MetaError, sendMedia, sendMessage, type OutgoingMedia } from './meta'
import { signObject } from '@/products/mcpcore/domains/workspace/server/media'

export type SendTarget = { id: string; workspace_id: string; contact_id: string; last_inbound_at: string | null; channel_id: string; kind: ChannelKind; provider: Provider; external_id: string; channel_status: string; recipient: string | null }
export type Payload = { texto: string; botoes?: string[]; commentId?: string }
export type SendResult = { id: string; status: 'entregue' | 'enviada' | 'falhou'; erro?: string }

export const TARGET_SQL = `SELECT c.id, c.workspace_id, c.contact_id, c.last_inbound_at, ch.id AS channel_id, ch.kind, ch.provider, ch.external_id, ch.status AS channel_status, i.external_id AS recipient
  FROM crm.conversations c JOIN crm.channels ch ON ch.id = c.channel_id
  LEFT JOIN crm.contact_identities i ON i.contact_id = c.contact_id AND i.channel_id = c.channel_id`

export async function loadTarget(service: Query, conversationId: string) {
  const [row] = await service<SendTarget>(`${TARGET_SQL} WHERE c.id = $1`, [conversationId])
  if (!row) throw new InboxError('NOT_FOUND', 'Conversa não encontrada.', 404)
  return row
}

const PARADO: Record<string, string> = { desconectado: 'Este canal foi desconectado. Conecte de novo em Canais.', conectando: 'Este número ainda não terminou de conectar. Leia o QR Code em Canais.' }

/** Envios automáticos por QR Code: o WhatsApp bloqueia número que dispara. Também corta conversa entre dois robôs. */
export const LIMITE_AUTOMATICO = { canalPorMinuto: 30, conversaPorHora: 30 }

/** O que vale para texto e arquivo antes de enviar. */
async function podeEnviar(service: Query, target: SendTarget, automatico: boolean) {
  if (target.provider === 'evolution' && automatico) {
    // Sem pessoa por trás, só responde quem escreveu há pouco.
    if (!windowOpen(target.kind, target.last_inbound_at)) throw new InboxError('WINDOW_CLOSED', 'Por QR Code, as automações só respondem quem escreveu nas últimas 24 horas.', 409)
    const [n] = await service<{ canal: number; conversa: number }>(`SELECT count(*) FILTER (WHERE m.created_at > now() - interval '1 minute')::int AS canal,
        count(*) FILTER (WHERE m.conversation_id = $2)::int AS conversa
      FROM crm.messages m JOIN crm.conversations c ON c.id = m.conversation_id
      WHERE c.channel_id = $1 AND m.direction = 'saida' AND m.sent_by IS NULL AND m.created_at > now() - interval '1 hour'`, [target.channel_id, target.id])
    if (n.canal >= LIMITE_AUTOMATICO.canalPorMinuto || n.conversa >= LIMITE_AUTOMATICO.conversaPorHora) throw new InboxError('RATE', 'Muitas mensagens automáticas em pouco tempo neste número. O envio parou para proteger o número de bloqueio.', 429)
  } else if (!canReply(target, target.last_inbound_at)) {
    throw new InboxError('WINDOW_CLOSED', 'Passaram 24 horas desde a última mensagem do cliente. Pela regra da Meta, agora só dá para enviar um modelo aprovado (pelos Disparos).', 409)
  }
}

/** Stores and sends. Throws InboxError for what can't be sent at all; a Meta failure comes back as status 'falhou'. */
export async function deliver(service: Query, target: SendTarget, payload: Payload, opts: { sentBy?: string | null; send?: typeof fetch } = {}): Promise<SendResult> {
  const text = payload.texto.trim()
  if (!text) throw new InboxError('EMPTY', 'Escreva a mensagem.')
  if (text.length > MAX_TEXT) throw new InboxError('TOO_LONG', `A mensagem passa de ${MAX_TEXT} caracteres.`)
  if (PARADO[target.channel_status]) throw new InboxError('CHANNEL_OFF', PARADO[target.channel_status], 409)
  if (!target.recipient && !payload.commentId) throw new InboxError('NO_RECIPIENT', 'Este contato ainda não escreveu neste canal.', 409)
  // A private reply to a comment is allowed without a previous message (Meta gives 7 days for it).
  if (!payload.commentId) await podeEnviar(service, target, !opts.sentBy)
  const buttons = payload.botoes?.filter(b => b.trim()).slice(0, 10)
  const [message] = await service<{ id: string }>(`INSERT INTO crm.messages (workspace_id, conversation_id, direction, kind, body, status, sent_by, buttons)
    VALUES ($1, $2, 'saida', 'texto', $3, 'enviando', $4, $5) RETURNING id`, [target.workspace_id, target.id, text, opts.sentBy ?? null, buttons?.length ? buttons : null])
  await service(`UPDATE crm.conversations SET last_message_at = now(), last_preview = $2${opts.sentBy ? ', unread = 0' : ''} WHERE id = $1`, [target.id, previewOf('texto', text)])

  if (target.kind === 'teste') {
    await service(`UPDATE crm.messages SET status = 'entregue', external_id = $2 WHERE id = $1`, [message.id, 'teste.' + randomUUID()])
    return { id: message.id, status: 'entregue' }
  }
  try {
    const [cred] = await service<{ token_sealed: string }>('SELECT token_sealed FROM crm_private.channel_credentials WHERE channel_id = $1', [target.channel_id])
    if (!cred) throw new InboxError('NO_CREDENTIALS', 'Este canal está sem credencial. Conecte de novo em Canais.', 409)
    const token = unseal(cred.token_sealed)
    const externalId = target.provider === 'evolution' ? await enviarTexto(opts.send ?? fetch, target.external_id, token, target.recipient!, text, buttons)
      : await sendMessage(opts.send ?? fetch, { kind: target.kind, externalId: target.external_id }, token,
      payload.commentId ? { commentId: payload.commentId } : { to: target.recipient! }, { text, buttons })
    // A status webhook can arrive before this update: never move the status backwards.
    await service(`UPDATE crm.messages SET external_id = coalesce(external_id, $2), status = CASE WHEN status = 'enviando' THEN 'enviada'::crm.message_status ELSE status END WHERE id = $1`, [message.id, externalId])
    return { id: message.id, status: 'enviada' }
  } catch (error) {
    const reason = error instanceof MetaError || error instanceof InboxError ? error.message : 'Falha inesperada ao enviar.'
    await service(`UPDATE crm.messages SET status = 'falhou', error = $2 WHERE id = $1`, [message.id, reason])
    if (error instanceof MetaError && error.tokenInvalid) {
      await service(`UPDATE crm.channels SET status = 'erro', last_error = $2 WHERE id = $1 AND status <> 'erro'`, [target.channel_id, target.provider === 'evolution' ? error.message : 'A Meta recusou o token. Conecte o canal de novo.'])
    }
    if (!(error instanceof MetaError || error instanceof InboxError)) console.error(JSON.stringify({ scope: 'crm', code: 'SEND_FAILED', message: (error as Error).message }))
    return { id: message.id, status: 'falhou', erro: reason }
  }
}

export type MediaPayload = { kind: OutgoingMedia['kind']; path: string; mime: string; name: string; caption?: string }
/** Sends a file already stored at `path` (drive bucket), with the same checks as text. */
export async function deliverMedia(service: Query, target: SendTarget, file: MediaPayload,
  opts: { sentBy?: string | null; send?: typeof fetch; sign?: (path: string) => Promise<string> } = {}): Promise<SendResult> {
  if (PARADO[target.channel_status]) throw new InboxError('CHANNEL_OFF', PARADO[target.channel_status], 409)
  if (!target.recipient) throw new InboxError('NO_RECIPIENT', 'Este contato ainda não escreveu neste canal.', 409)
  await podeEnviar(service, target, !opts.sentBy)
  const caption = file.caption?.trim().slice(0, 1024) || null
  const [message] = await service<{ id: string }>(`INSERT INTO crm.messages (workspace_id, conversation_id, direction, kind, body, media_path, media_mime, media_name, status, sent_by)
    VALUES ($1, $2, 'saida', $3, $4, $5, $6, $7, 'enviando', $8) RETURNING id`, [target.workspace_id, target.id, file.kind, caption, file.path, file.mime, file.name, opts.sentBy ?? null])
  await service(`UPDATE crm.conversations SET last_message_at = now(), last_preview = $2${opts.sentBy ? ', unread = 0' : ''} WHERE id = $1`, [target.id, previewOf(file.kind, caption)])
  if (target.kind === 'teste') {
    await service(`UPDATE crm.messages SET status = 'entregue', external_id = $2 WHERE id = $1`, [message.id, 'teste.' + randomUUID()])
    return { id: message.id, status: 'entregue' }
  }
  try {
    const [cred] = await service<{ token_sealed: string }>('SELECT token_sealed FROM crm_private.channel_credentials WHERE channel_id = $1', [target.channel_id])
    if (!cred) throw new InboxError('NO_CREDENTIALS', 'Este canal está sem credencial. Conecte de novo em Canais.', 409)
    // Meta downloads the file from this link right away; one hour is plenty.
    const link = await (opts.sign ?? (p => signObject(p, 3600)))(file.path)
    const token = unseal(cred.token_sealed), media = { kind: file.kind, link, name: file.name, caption: caption ?? undefined }
    const externalId = target.provider === 'evolution' ? await enviarArquivo(opts.send ?? fetch, target.external_id, token, target.recipient, { ...media, mime: file.mime })
      : await sendMedia(opts.send ?? fetch, { kind: target.kind, externalId: target.external_id }, token, target.recipient, media)
    await service(`UPDATE crm.messages SET external_id = coalesce(external_id, $2), status = CASE WHEN status = 'enviando' THEN 'enviada'::crm.message_status ELSE status END WHERE id = $1`, [message.id, externalId])
    return { id: message.id, status: 'enviada' }
  } catch (error) {
    const reason = error instanceof MetaError || error instanceof InboxError ? error.message : 'Falha inesperada ao enviar.'
    await service(`UPDATE crm.messages SET status = 'falhou', error = $2 WHERE id = $1`, [message.id, reason])
    if (!(error instanceof MetaError || error instanceof InboxError)) console.error(JSON.stringify({ scope: 'crm', code: 'SEND_MEDIA_FAILED', message: (error as Error).message }))
    return { id: message.id, status: 'falhou', erro: reason }
  }
}
