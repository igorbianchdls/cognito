// Webhooks de saída do CRM: o banco põe cada evento (contato criado, negócio ganho, mensagem recebida…) na fila de cada
// webhook ativo que o assina (crm.emit_row); o relógio de um minuto entrega com assinatura HMAC e tenta de novo com
// espera crescente. Assinatura: cabeçalho X-Otto-Assinatura "t=<segundos>,v1=<HMAC-SHA256 hex de "t.corpo">".
import { createHmac, randomBytes } from 'node:crypto'
import { seal, unseal } from '../core/crypto'
import { InboxError, type Query } from '../core/db'

export const EVENTOS_CRM = [
  'contato.criado', 'contato.alterado', 'empresa.criada', 'empresa.alterada', 'negocio.criado', 'negocio.alterado', 'negocio.movido',
  'negocio.ganho', 'negocio.perdido', 'atividade.criada', 'atividade.concluida', 'conversa.criada', 'mensagem.recebida',
] as const
export const MAX_TENTATIVAS = 8
const ESPERA_MIN = [1, 5, 30, 120, 360, 720, 1440]

const guardar = (s: string) => { try { return seal(s) } catch { return 'claro:' + s } }
const abrir = (s: string) => (s.startsWith('claro:') ? s.slice(6) : unseal(s))

export function assinar(segredo: string, corpo: string, agora = Date.now()) {
  const t = Math.floor(agora / 1000)
  return `t=${t},v1=${createHmac('sha256', segredo).update(`${t}.${corpo}`).digest('hex')}`
}

/** Cria o webhook e guarda o segredo (pelo servidor, depois de conferir que a pessoa pode alterar). O segredo só aparece nesta resposta. */
export async function criarWebhook(service: Query, ws: string, url: string, eventos: string[], por: string) {
  if (!/^https:\/\//.test(url)) throw new InboxError('INVALID', 'Use um endereço https://.', 400)
  const invalidos = eventos.filter(e => !(EVENTOS_CRM as readonly string[]).includes(e))
  if (invalidos.length) throw new InboxError('INVALID', `Eventos desconhecidos: ${invalidos.join(', ')}. Eventos: ${EVENTOS_CRM.join(', ')}.`, 400)
  const [w] = await service<{ id: string }>('INSERT INTO crm.webhooks (workspace_id, url, events, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [ws, url, [...new Set(eventos)], por])
  const segredo = 'whsec_' + randomBytes(24).toString('base64url')
  await service('INSERT INTO crm_private.webhook_secrets (webhook_id, secret) VALUES ($1, $2)', [w.id, guardar(segredo)])
  return { id: w.id, segredo }
}

type Item = { id: string; webhook_id: string; payload: unknown; attempts: number; url: string; secret: string }

async function entregar(service: Query, send: typeof fetch, it: Item) {
  const corpo = JSON.stringify(it.payload)
  let status: number | null = null, erro: string | null = null
  try {
    const r = await send(it.url, { method: 'POST', body: corpo, signal: AbortSignal.timeout(10000), redirect: 'manual',
      headers: { 'content-type': 'application/json', 'user-agent': 'Otto-CRM-Webhooks/1.0', 'x-otto-assinatura': assinar(abrir(it.secret), corpo), 'x-otto-entrega': String(it.id) } })
    status = r.status
    if (r.status < 200 || r.status >= 300) erro = `Respondeu ${r.status}.`
  } catch (e) { erro = (e as Error).name === 'TimeoutError' ? 'Não respondeu em 10 s.' : 'Não foi possível conectar.' }
  const tentativas = it.attempts + 1
  if (!erro) await service(`UPDATE crm_private.outbox SET status = 'entregue', attempts = $2, delivered_at = now(), last_error = NULL WHERE id = $1`, [it.id, tentativas])
  else await service(`UPDATE crm_private.outbox SET attempts = $2, last_error = $3, status = CASE WHEN $2 >= ${MAX_TENTATIVAS} THEN 'desistiu' ELSE 'pendente' END,
      next_at = now() + make_interval(mins => $4) WHERE id = $1`, [it.id, tentativas, erro, ESPERA_MIN[Math.min(tentativas - 1, ESPERA_MIN.length - 1)]])
  await service('UPDATE crm.webhooks SET last_status = $2, last_error = $3, last_at = now() WHERE id = $1', [it.webhook_id, status, erro])
  return !erro
}

/** Parte do relógio: entrega o que está na fila (no máximo `lote` por minuto). */
export async function entregarFila(service: Query, send: typeof fetch = fetch, lote = 50) {
  const itens = await service<Item>(`WITH x AS (SELECT o.id FROM crm_private.outbox o WHERE o.status = 'pendente' AND o.next_at <= now() ORDER BY o.next_at LIMIT $1 FOR UPDATE SKIP LOCKED)
    UPDATE crm_private.outbox o SET next_at = now() + interval '2 minutes' FROM x, crm.webhooks w, crm_private.webhook_secrets s
    WHERE o.id = x.id AND w.id = o.webhook_id AND s.webhook_id = w.id AND w.active
    RETURNING o.id::text, o.webhook_id, o.payload, o.attempts, w.url, s.secret`, [lote])
  let ok = 0
  for (const it of itens) if (await entregar(service, send, it)) ok++
  await service(`DELETE FROM crm_private.outbox WHERE (status = 'entregue' AND delivered_at < now() - interval '7 days') OR (status = 'desistiu' AND created_at < now() - interval '30 days')`)
  return { enviados: ok, falhas: itens.length - ok }
}

/** Manda um evento de teste agora, sem esperar o relógio. */
export async function testarWebhook(service: Query, ws: string, id: string, send: typeof fetch = fetch) {
  const [w] = await service<{ id: string }>('SELECT id FROM crm.webhooks WHERE id = $1 AND workspace_id = $2', [id, ws])
  if (!w) throw new InboxError('NOT_FOUND', 'Webhook não encontrado.', 404)
  const [o] = await service<{ id: string }>(`INSERT INTO crm_private.outbox (workspace_id, webhook_id, event, payload) VALUES ($1, $2, 'teste',
    jsonb_build_object('evento', 'teste', 'empresa_id', $1::text, 'em', now(), 'dados', jsonb_build_object('mensagem', 'Webhook do CRM do Otto funcionando.'))) RETURNING id::text`, [ws, id])
  const [it] = await service<Item>(`SELECT o.id::text, o.webhook_id, o.payload, o.attempts, w.url, s.secret FROM crm_private.outbox o JOIN crm.webhooks w ON w.id = o.webhook_id
    JOIN crm_private.webhook_secrets s ON s.webhook_id = w.id WHERE o.id = $1`, [o.id])
  const entregue = await entregar(service, send, it)
  const [r] = await service<{ last_status: number | null; last_error: string | null }>('SELECT last_status, last_error FROM crm.webhooks WHERE id = $1', [id])
  return { entregue, status: r.last_status ?? undefined, erro: r.last_error ?? undefined }
}
