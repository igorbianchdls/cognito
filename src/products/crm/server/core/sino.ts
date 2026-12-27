// Os avisos do CRM no sino do menu do Otto (crm.notifications): uma linha por pessoa, sem repetir a mesma chave.
import { InboxError, type Db, type Person, type Query } from './db'
import { UUID } from './http'

let temSino = false

/** A tabela pode ainda não existir (código publicado antes da migração): pergunta de novo até ela aparecer. */
async function existe(service: Query) {
  return temSino ||= !!(await service<{ ok: boolean }>(`SELECT to_regclass('crm.notifications') IS NOT NULL AS ok`))[0]?.ok
}

/** Devolve false quando o aviso já tinha saído. */
export async function avisarNoSino(service: Query, a: { ws: string; user: string; texto: string; link: string; chave: string }) {
  if (!await existe(service)) return false
  const rows = await service('INSERT INTO crm.notifications (workspace_id, user_id, text, link, key) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (key) DO NOTHING RETURNING 1',
    [a.ws, a.user, a.texto.slice(0, 500), a.link, a.chave.slice(0, 300)])
  return rows.length > 0
}

export type Aviso = { id: string; texto: string; link: string; lido_em: string | null; criado_em: string }

/** Os avisos da pessoa na empresa aberta (os 50 mais recentes) e quantos não foram lidos. */
export async function listarAvisos(quem: Person, db: Db): Promise<{ avisos: Aviso[]; nao_lidos: number }> {
  if (!await existe(db.service)) return { avisos: [], nao_lidos: 0 }
  return db.asPerson(quem, async q => ({
    avisos: await q<Aviso>('SELECT id, text AS texto, link, read_at AS lido_em, created_at AS criado_em FROM crm.notifications WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 50', [quem.orgId, quem.userId]),
    nao_lidos: (await q<{ n: number }>('SELECT count(*)::int AS n FROM crm.notifications WHERE workspace_id = $1 AND user_id = $2 AND read_at IS NULL', [quem.orgId, quem.userId]))[0].n,
  }))
}

/** Marca como lidos os avisos indicados em `ids`, ou todos com `todos: true`. */
export async function lerAvisos(quem: Person, pedido: Record<string, unknown>, db: Db) {
  const ids = pedido.todos === true ? null : pedido.ids
  if (ids !== null && !(Array.isArray(ids) && ids.length > 0 && ids.length <= 50 && ids.every(i => typeof i === 'string' && UUID.test(i)))) throw new InboxError('INVALID', 'Diga quais avisos foram lidos.')
  if (!await existe(db.service)) return
  await db.asPerson(quem, q => q('UPDATE crm.notifications SET read_at = now() WHERE workspace_id = $1 AND user_id = $2 AND read_at IS NULL AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))', [quem.orgId, quem.userId, ids]))
}
