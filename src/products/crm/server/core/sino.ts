// Aviso no sino do Otto (notas.notificacoes): uma linha por pessoa, sem repetir a mesma chave.
import type { Query } from './db'

let temSino: boolean | null = null

/** Devolve false quando o sino não existe neste banco (testes sem o Notas) ou o aviso já tinha saído. */
export async function avisarNoSino(service: Query, a: { ws: string; user: string; texto: string; link: string; chave: string }) {
  temSino ??= !!(await service<{ ok: boolean }>(`SELECT to_regclass('notas.notificacoes') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'notas' AND table_name = 'notificacoes' AND column_name = 'link') AS ok`))[0]?.ok
  if (!temSino) return false
  const rows = await service(`INSERT INTO notas.notificacoes (workspace_id, user_id, tipo, texto, link, chave) VALUES ($1, $2, 'lembrete', $3, $4, $5) ON CONFLICT (chave) DO NOTHING RETURNING 1`,
    [a.ws, a.user, a.texto.slice(0, 500), a.link, a.chave.slice(0, 300)])
  return rows.length > 0
}
