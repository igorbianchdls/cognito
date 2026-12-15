// Chaves de API: outros sistemas e o CLI falam com o Otto sem o login do navegador. A chave (otto_sk_ + 40 caracteres)
// aparece uma vez; guardamos só o sha256. Ela age como quem a criou, na empresa em que foi criada, com as regras de
// acesso de sempre: se essa pessoa sair da empresa ou virar só leitura, a chave perde o acesso junto. Os escopos limitam
// ainda mais (uma chave de leitura nunca altera nada). Limite de pedidos por minuto, contado no banco (vale entre
// todos os servidores).
import { createHash, randomBytes } from 'node:crypto'
import { AnalyticsError, comoPessoa, doServidor, type Contexto } from './pg'

export const ESCOPOS = ['analytics:leitura', 'analytics:escrita', 'erp:leitura', 'erp:escrita', 'notas:leitura', 'notas:escrita', 'crm:leitura', 'crm:escrita'] as const
export type EscopoChave = (typeof ESCOPOS)[number]
export const LIMITE_POR_MINUTO = Number(process.env.OTTO_API_LIMITE_MINUTO ?? 120)
const FORMATO = /^otto_sk_[0-9a-f]{40}$/

export const hashDaChave = (chave: string) => createHash('sha256').update(chave).digest('hex')
export const pareceChave = (s: string) => FORMATO.test(s)

/** Gera a chave: o texto completo (mostrado uma vez), o prefixo (para reconhecer na lista) e o hash (o que fica guardado). */
export function novaChave() {
  const chave = `otto_sk_${randomBytes(20).toString('hex')}`
  return { chave, prefixo: chave.slice(0, 12), hash: hashDaChave(chave) }
}

type Linha = { id: string; workspace_id: string; criado_por: string; escopos: string[]; revogada_em: string | null; prefixo: string; expirada: boolean }

/** Confere a chave do cabeçalho Authorization e devolve como quem ela age. Erros com status para a resposta. Sem `precisa`
 * (o conector MCP), aceita qualquer escopo e devolve os escopos para filtrar as ferramentas. */
export async function autenticarChave(chave: string, precisa?: EscopoChave): Promise<Contexto & { chaveId: string; prefixo: string; escopos: EscopoChave[] }> {
  if (!pareceChave(chave)) throw new AnalyticsError('Chave de API inválida.', 401)
  const [k] = await doServidor(db => db.query<Linha>('SELECT id, workspace_id, criado_por, escopos, revogada_em, prefixo, coalesce(expira_em <= now(), false) AS expirada FROM chaves.chaves_api WHERE hash = $1', [hashDaChave(chave)]))
  if (!k || k.revogada_em) throw new AnalyticsError(k ? 'Esta chave foi revogada.' : 'Chave de API inválida.', 401)
  if (k.expirada) throw new AnalyticsError('Esta chave expirou. Crie um token novo em Configurações › Tokens.', 401)
  if (precisa && !k.escopos.includes(precisa)) throw new AnalyticsError(`Esta chave não tem o escopo ${precisa}.`, 403)
  const [uso] = await doServidor(async db => {
    if (Math.random() < 0.02) await db.query("DELETE FROM chaves.chaves_api_uso WHERE minuto < now() - interval '1 hour'")
    await db.query("UPDATE chaves.chaves_api SET ultimo_uso = now() WHERE id = $1 AND (ultimo_uso IS NULL OR ultimo_uso < now() - interval '1 minute')", [k.id])
    return db.query<{ n: number }>(`INSERT INTO chaves.chaves_api_uso (chave_id, minuto, n) VALUES ($1, date_trunc('minute', now()), 1)
      ON CONFLICT (chave_id, minuto) DO UPDATE SET n = chaves.chaves_api_uso.n + 1 RETURNING n`, [k.id])
  })
  if (uso.n > LIMITE_POR_MINUTO) throw new AnalyticsError(`Limite de ${LIMITE_POR_MINUTO} pedidos por minuto desta chave. Tente de novo em instantes.`, 429)
  const ctx = { userId: k.criado_por, orgId: k.workspace_id }
  // A pessoa que criou continua na empresa? (as regras de acesso decidiriam de qualquer forma; aqui a mensagem fica clara)
  const ok = await comoPessoa(ctx, db => db.query<{ ok: boolean }>('SELECT acesso.can_read(acesso.org()) AS ok'))
  if (!ok[0]?.ok) throw new AnalyticsError('Quem criou esta chave não tem mais acesso à empresa. Crie uma nova chave.', 401)
  return { ...ctx, chaveId: k.id, prefixo: k.prefixo, escopos: k.escopos as EscopoChave[] }
}

// ---------------------------------------------------------------- gestão (na tela, com o login): as regras do banco valem

export type ChaveVisivel = { id: string; nome: string; prefixo: string; criado_por: string; escopos: string[]; ultimo_uso: string | null; revogada_em: string | null; expira_em: string | null; created_at: string }
const COLUNAS = 'id, nome, prefixo, criado_por, escopos, ultimo_uso, revogada_em, expira_em, created_at'
/** Validades que a tela oferece (dias); null = sem validade. */
export const VALIDADES_DIAS = [7, 30, 90, 365] as const

export const listarChaves = (ctx: Contexto) => comoPessoa(ctx, db => db.query<ChaveVisivel>(`SELECT ${COLUNAS} FROM chaves.chaves_api ORDER BY revogada_em IS NOT NULL, created_at DESC`))

export async function criarChave(ctx: Contexto, nome: string, escopos: EscopoChave[], validadeDias: number | null = null) {
  const n = nome.trim()
  if (!n || n.length > 80) throw new AnalyticsError('Dê um nome de até 80 letras para a chave.')
  const es = [...new Set(escopos)].filter(e => (ESCOPOS as readonly string[]).includes(e))
  if (!es.length) throw new AnalyticsError('Escolha ao menos um escopo.')
  if (validadeDias !== null && !(VALIDADES_DIAS as readonly number[]).includes(validadeDias)) throw new AnalyticsError('Escolha uma validade de 7, 30, 90 ou 365 dias, ou sem validade.')
  const k = novaChave()
  const [linha] = await comoPessoa(ctx, db => db.query<ChaveVisivel>(`INSERT INTO chaves.chaves_api (workspace_id, nome, prefixo, hash, criado_por, escopos, expira_em)
    VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END) RETURNING ${COLUNAS}`, [ctx.orgId, n, k.prefixo, k.hash, ctx.userId, es, validadeDias]))
  return { chave: linha, segredo: k.chave }
}

export async function revogarChave(ctx: Contexto, id: string) {
  const r = await comoPessoa(ctx, db => db.query(`UPDATE chaves.chaves_api SET revogada_em = now() WHERE id = $1 AND revogada_em IS NULL RETURNING id`, [id]))
  if (!r.length) throw new AnalyticsError('Chave não encontrada, já revogada, ou seu perfil só pode visualizar.', 404)
  return { ok: true }
}
