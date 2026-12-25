// Canal de WhatsApp por QR Code (Evolution API): conectar, mostrar o código, reconectar, desligar e conferir a conexão.
// Não é oficial: a pessoa aceita o risco antes, as campanhas não saem por aqui e as automações só respondem quem escreveu.
import { randomBytes } from 'node:crypto'
import { InboxError, requireWriter, type Db, type Person, type Query } from '../core/db'
import { seal } from '../core/crypto'
import { apagarInstancia, criarInstancia, estadoInstancia, EvolutionError, evolutionPronta, pedirQr, type EventoConexao } from './evolution'

export type QrDeps = { db: Db; send?: typeof fetch; origem: string }
type Canal = { id: string; external_id: string; status: string; display: string | null; provider: string }
export type EstadoQr = { id: string; situacao: 'conectando' | 'conectado'; qr: string | null; numero: string | null }

/** Números por QR Code que uma empresa pode ter: o servidor é de todos. */
export const MAX_QR = 5
export const CAIU = 'O WhatsApp desconectou este aparelho. Leia o QR Code de novo.'

export const numeroBonito = (n: string) => {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(n)
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : '+' + n
}
const traduzir = (e: unknown): never => { throw e instanceof EvolutionError ? new InboxError('EVOLUTION', e.message, 502) : e }

async function meuCanal(person: Person, id: string, db: Db) {
  const canal = await db.asPerson(person, async q => {
    const [c] = await q<Canal>('SELECT id, external_id, status::text, display, provider FROM crm.channels WHERE id = $1 AND workspace_id = $2', [id, person.orgId])
    if (!c) throw new InboxError('NOT_FOUND', 'Canal não encontrado nesta empresa.', 404)
    await requireWriter(q, person.orgId)
    return c
  })
  if (canal.provider !== 'evolution') throw new InboxError('NOT_QR', 'Este canal não é por QR Code.', 409)
  return canal
}

async function guardarChave(service: Query, canalId: string) {
  const token = randomBytes(24).toString('hex').toUpperCase()
  await service(`INSERT INTO crm_private.channel_credentials (channel_id, token_sealed) VALUES ($1, $2)
    ON CONFLICT (channel_id) DO UPDATE SET token_sealed = excluded.token_sealed, updated_at = now()`, [canalId, seal(token)])
  return token
}

/** Cria o canal e devolve o primeiro QR Code. */
export async function conectarQr(person: Person, input: { nome?: unknown; aceite?: unknown }, deps: QrDeps): Promise<EstadoQr> {
  await deps.db.asPerson(person, q => requireWriter(q, person.orgId))
  if (input.aceite !== true) throw new InboxError('RISCO', 'Para conectar por QR Code, confirme que você entendeu o risco de bloqueio do número.')
  if (!evolutionPronta()) throw new InboxError('EVOLUTION_OFF', 'A conexão por QR Code ainda não está ligada no Otto.', 503)
  const { service } = deps.db, instancia = 'otto-' + randomBytes(12).toString('hex')
  const [{ n }] = await service<{ n: number }>(`SELECT count(*)::int AS n FROM crm.channels WHERE workspace_id = $1 AND provider = 'evolution' AND status <> 'desconectado'`, [person.orgId])
  if (n >= MAX_QR) throw new InboxError('LIMIT', `A empresa pode ter até ${MAX_QR} números por QR Code. Desconecte um para conectar outro.`, 409)
  const nome = typeof input.nome === 'string' && input.nome.trim() ? input.nome.trim().slice(0, 80) : 'WhatsApp'
  const [canal] = await service<{ id: string }>(`INSERT INTO crm.channels (workspace_id, kind, name, external_id, status, provider, risk_accepted_at, risk_accepted_by, created_by)
    VALUES ($1, 'whatsapp', $2, $3, 'conectando', 'evolution', now(), $4, $4) RETURNING id`, [person.orgId, nome, instancia, person.userId])
  try {
    const qr = await criarInstancia(deps.send ?? fetch, instancia, await guardarChave(service, canal.id), deps.origem)
    return { id: canal.id, situacao: 'conectando', qr, numero: null }
  } catch (error) {
    // Nada foi conectado: o canal some e a instância que possa ter ficado no servidor também.
    await service('DELETE FROM crm.channels WHERE id = $1', [canal.id])
    await apagarInstancia(deps.send ?? fetch, instancia).catch(() => undefined)
    return traduzir(error)
  }
}

/**
 * A tela chama de poucos em poucos segundos: devolve o código atual ou avisa que conectou. Logo depois da leitura o
 * WhatsApp fecha e reabre a conexão; por isso só `novo` (a pessoa pediu) religa um canal fechado, desligado ou que caiu.
 */
export async function lerQr(person: Person, id: string, novo: boolean, deps: QrDeps): Promise<EstadoQr> {
  const canal = await meuCanal(person, id, deps.db), send = deps.send ?? fetch
  if (!evolutionPronta()) throw new InboxError('EVOLUTION_OFF', 'A conexão por QR Code ainda não está ligada no Otto.', 503)
  if (canal.status === 'desconectado' && !novo) throw new InboxError('CHANNEL_OFF', 'Este canal foi desconectado.', 409)
  try {
    const estado = canal.status === 'desconectado' ? null : await estadoInstancia(send, canal.external_id)
    if (estado === 'open') {
      await deps.db.service(`UPDATE crm.channels SET status = 'conectado', last_error = NULL WHERE id = $1 AND status <> 'desconectado'`, [id])
      return { id, situacao: 'conectado', qr: null, numero: canal.display }
    }
    if (estado !== 'connecting' && !novo) return { id, situacao: 'conectando', qr: null, numero: canal.display }
    const qr = estado ? await pedirQr(send, canal.external_id)
      // Desligado antes, ou sumiu do servidor: cria a instância de novo, com outra chave. O histórico é do canal, não dela.
      : await criarInstancia(send, canal.external_id, await guardarChave(deps.db.service, id), deps.origem)
    await deps.db.service(`UPDATE crm.channels SET status = 'conectando', last_error = NULL WHERE id = $1 AND status <> 'conectando'`, [id])
    return { id, situacao: 'conectando', qr, numero: canal.display }
  } catch (error) { return traduzir(error) }
}

/** Aviso de conexão da Evolution. Um canal desligado pela pessoa não volta sozinho. */
export async function aplicarConexao(service: Query, e: EventoConexao) {
  if (e.estado === 'conectado') {
    await service(`UPDATE crm.channels SET status = 'conectado', last_error = NULL, display = coalesce($2, display) WHERE external_id = $1 AND provider = 'evolution' AND status <> 'desconectado'`,
      [e.instancia, e.numero && /^[0-9]{8,15}$/.test(e.numero) ? numeroBonito(e.numero) : null])
  } else {
    await service(`UPDATE crm.channels SET status = 'erro', last_error = $2 WHERE external_id = $1 AND provider = 'evolution' AND status = 'conectado'`, [e.instancia, CAIU])
  }
}

/** Parte do relógio: confere no servidor se os números continuam ligados (um aviso pode se perder). */
export async function conferirConexoes(service: Query, send: typeof fetch = fetch) {
  if (!evolutionPronta()) return null
  const canais = await service<{ id: string; external_id: string; status: string }>(`SELECT id, external_id, status::text FROM crm.channels
    WHERE provider = 'evolution' AND status IN ('conectado', 'erro') ORDER BY random() LIMIT 100`)
  let mudaram = 0, semResposta = 0
  for (let i = 0; i < canais.length; i += 10) {
    await Promise.all(canais.slice(i, i + 10).map(async c => {
      const estado = await estadoInstancia(send, c.external_id).catch(() => 'falhou' as const)
      if (estado === 'falhou') { semResposta++; return }
      if (estado === 'connecting') return
      const novo = estado === 'open' ? 'conectado' : 'erro'
      if (novo === c.status) return
      mudaram += (await service(`UPDATE crm.channels SET status = $2::crm.channel_status, last_error = $3 WHERE id = $1 AND status::text = $4 RETURNING id`, [c.id, novo, novo === 'erro' ? CAIU : null, c.status])).length
    }))
    if (semResposta >= 10) break // servidor fora do ar: não insiste
  }
  if (semResposta) console.error(JSON.stringify({ scope: 'crm', code: 'EVOLUTION_SEM_RESPOSTA', canais: semResposta }))
  return { conferidos: canais.length, mudaram, sem_resposta: semResposta }
}
