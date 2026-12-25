// Aviso no sino do Otto (shared.notificacoes): uma linha por pessoa, sem repetir a mesma chave.
import type { Query } from './db'

let temSino: boolean | null = null

/** Devolve false quando o sino não existe neste banco (migração ainda não aplicada) ou o aviso já tinha saído. */
export async function avisarNoSino(service: Query, a: { ws: string; user: string; texto: string; link: string; chave: string }) {
  temSino ??= !!(await service<{ ok: boolean }>(`SELECT to_regclass('shared.notificacoes') IS NOT NULL AS ok`))[0]?.ok
  if (!temSino) return false
  const rows = await service(`INSERT INTO shared.notificacoes (workspace_id, user_id, texto, link, chave) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (chave) DO NOTHING RETURNING 1`,
    [a.ws, a.user, a.texto.slice(0, 500), a.link, a.chave.slice(0, 300)])
  return rows.length > 0
}
