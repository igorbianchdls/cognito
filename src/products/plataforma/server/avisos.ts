// O sino do Otto: os avisos de cada pessoa na empresa ativa (hoje, os lembretes e alertas do CRM, gravados por
// crm/server/core/sino.ts). A tabela shared.notificacoes não é aberta ao navegador: o servidor confere que a pessoa é da
// empresa e filtra por ela em toda consulta.
import { comoPessoa, doServidor, ErroApi, type Contexto } from './pg'

export type Aviso = { id: string; texto: string; link: string | null; lida_em: string | null; created_at: string }

async function conferirAcesso(ctx: Contexto) {
  const [r] = await comoPessoa(ctx, db => db.query<{ ok: boolean }>('SELECT acesso.can_read($1) AS ok', [ctx.orgId]))
  if (!r?.ok) throw new ErroApi('Você não tem acesso a esta empresa.', 403)
}

/** Os 50 avisos mais recentes e quantos não foram lidos. */
export async function listarAvisos(ctx: Contexto) {
  await conferirAcesso(ctx)
  return doServidor(async db => {
    const avisos = await db.query<Aviso>(`SELECT id, texto, link, lida_em, created_at FROM shared.notificacoes
      WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 50`, [ctx.orgId, ctx.userId])
    const [{ n }] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM shared.notificacoes WHERE workspace_id = $1 AND user_id = $2 AND lida_em IS NULL', [ctx.orgId, ctx.userId])
    return { avisos, nao_lidos: n }
  })
}

/** Marca como lidos os avisos indicados (ou todos), só os da própria pessoa nesta empresa. */
export async function marcarLidos(ctx: Contexto, ids: string[] | 'todos') {
  await conferirAcesso(ctx)
  await doServidor(db => db.query(`UPDATE shared.notificacoes SET lida_em = now()
    WHERE workspace_id = $1 AND user_id = $2 AND lida_em IS NULL AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))`, [ctx.orgId, ctx.userId, ids === 'todos' ? null : ids]))
  return { ok: true }
}
