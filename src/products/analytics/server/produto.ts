// O que completa o lado "produto" (PostHog) e as explorações do GA: resultados das pesquisas, contas (B2B), editor SQL
// (só leitura, só os eventos da empresa), a barra sobre o site (token assinado, mapa de calor e ações), erros do site,
// sobreposição de segmentos e a previsão de compra.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { filtro, type Filtro } from '../shared/consulta'
import { filtroSql, mapaDeCalor, Sql, TZ } from './motor'
import { AnalyticsError, doServidor, getPool, type Contexto, type Db } from './pg'

// ---------------------------------------------------------------- pesquisas

export const pergunta = () => z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('nps'), texto: z.string().trim().min(1).max(200) }).strict(),
  z.object({ tipo: z.literal('escala'), texto: z.string().trim().min(1).max(200), max: z.union([z.literal(5), z.literal(10)]).default(5) }).strict(),
  z.object({ tipo: z.literal('escolha'), texto: z.string().trim().min(1).max(200), opcoes: z.array(z.string().trim().min(1).max(80)).min(2).max(8), varias: z.boolean().default(false) }).strict(),
  z.object({ tipo: z.literal('texto'), texto: z.string().trim().min(1).max(200) }).strict(),
])
export const alvoPesquisa = () => z.object({
  paginas: z.array(z.string().max(300)).max(10).default([]),      // contém; vazio = todas
  atraso_s: z.number().int().min(0).max(600).default(5),
  amostra: z.number().int().min(1).max(100).default(100),          // % de quem pode ver
  so_identificados: z.boolean().default(false),
}).strict()

type Pergunta = z.infer<ReturnType<typeof pergunta>>
/** Respostas por pergunta: NPS (promotores, neutros, detratores e a nota), escala (média e distribuição), escolhas e textos. */
export async function resultadoPesquisa(db: Db, id: string) {
  const [s] = await db.query<{ id: string; property_id: string; name: string; perguntas: Pergunta[]; created_at: string }>('SELECT id, property_id, name, perguntas, created_at FROM analytics.surveys WHERE id = $1', [id])
  if (!s) throw new AnalyticsError('Pesquisa não encontrada.', 404)
  const [n] = await db.query<{ vistas: number; respostas: number; fechadas: number }>(`SELECT (count(DISTINCT e.person) FILTER (WHERE e.event = 'pesquisa_vista'))::int AS vistas,
      (count(DISTINCT e.person) FILTER (WHERE e.event = 'pesquisa_respondida'))::int AS respostas, (count(DISTINCT e.person) FILTER (WHERE e.event = 'pesquisa_fechada'))::int AS fechadas
    FROM analytics.events_people e WHERE e.property_id = $1 AND e.properties ->> 'pesquisa' = $2 AND e.event IN ('pesquisa_vista', 'pesquisa_respondida', 'pesquisa_fechada')`, [s.property_id, id])
  const respostas = await db.query<{ respostas: Record<string, unknown>; quando: string; pessoa: string }>(`SELECT DISTINCT ON (e.person) e.properties -> 'respostas' AS respostas, e."timestamp" AS quando, e.person AS pessoa
    FROM analytics.events_people e WHERE e.property_id = $1 AND e.event = 'pesquisa_respondida' AND e.properties ->> 'pesquisa' = $2 ORDER BY e.person, e."timestamp" DESC`, [s.property_id, id])
  const perguntas = s.perguntas.map((p, i) => {
    const vals = respostas.map(r => r.respostas?.[String(i)]).filter(v => v != null && v !== '')
    if (p.tipo === 'nps' || p.tipo === 'escala') {
      const nums = vals.map(Number).filter(Number.isFinite), max = p.tipo === 'nps' ? 10 : p.max
      const dist = Array.from({ length: max + (p.tipo === 'nps' ? 1 : 0) }, (_, k) => { const v = p.tipo === 'nps' ? k : k + 1; return { valor: v, n: nums.filter(x => x === v).length } })
      const media = nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length * 10) / 10 : null
      if (p.tipo === 'escala') return { ...p, total: nums.length, media, distribuicao: dist }
      const prom = nums.filter(x => x >= 9).length, det = nums.filter(x => x <= 6).length
      return { ...p, total: nums.length, media, distribuicao: dist, promotores: prom, neutros: nums.length - prom - det, detratores: det, nps: nums.length ? Math.round((prom - det) / nums.length * 100) : null }
    }
    if (p.tipo === 'escolha') {
      const cont = new Map<string, number>()
      for (const v of vals) for (const x of (Array.isArray(v) ? v : [v])) cont.set(String(x), (cont.get(String(x)) ?? 0) + 1)
      return { ...p, total: vals.length, opcoes_contagem: p.opcoes.map(o => ({ opcao: o, n: cont.get(o) ?? 0 })) }
    }
    return { ...p, total: vals.length, textos: respostas.filter(r => r.respostas?.[String(i)]).slice(0, 200).map(r => ({ texto: String(r.respostas[String(i)]).slice(0, 1000), quando: r.quando, pessoa: r.pessoa })) }
  })
  return { pesquisa: { id: s.id, name: s.name }, vistas: n?.vistas ?? 0, respostas: n?.respostas ?? 0, fechadas: n?.fechadas ?? 0,
    taxa_resposta: n?.vistas ? Math.round(n.respostas / n.vistas * 1000) / 10 : null, perguntas }
}

// ---------------------------------------------------------------- contas (B2B)

export async function contas(db: Db, propertyId: string, busca = '') {
  return db.query(`SELECT e.group_id AS conta, max(g.name) AS nome, count(DISTINCT e.person)::int AS pessoas, count(DISTINCT e.session_id)::int AS sessoes, count(*)::int AS eventos,
      min(e."timestamp") AS primeira_vez, max(e."timestamp") AS ultima_vez,
      count(DISTINCT (e."timestamp" AT TIME ZONE '${TZ}')::date) FILTER (WHERE e."timestamp" >= now() - interval '30 days')::int AS dias_ativos_30,
      COALESCE(sum(CASE WHEN e.properties ->> 'valor' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (e.properties ->> 'valor')::numeric END) FILTER (WHERE e.event = 'compra'), 0)::float8 AS receita
    FROM analytics.events_people e LEFT JOIN analytics.groups g ON g.property_id = e.property_id AND g.group_id = e.group_id
    WHERE e.property_id = $1 AND e.group_id IS NOT NULL AND e."timestamp" >= now() - interval '400 days' AND ($2 = '' OR e.group_id ILIKE '%' || $2 || '%' OR g.name ILIKE '%' || $2 || '%')
    GROUP BY 1 ORDER BY ultima_vez DESC LIMIT 200`, [propertyId, busca])
}

export async function conta(db: Db, propertyId: string, id: string) {
  const [g] = await db.query<{ group_id: string; name: string | null; props: Record<string, unknown>; first_seen: string }>('SELECT group_id, name, props, first_seen FROM analytics.groups WHERE property_id = $1 AND group_id = $2', [propertyId, id])
  const pessoas = await db.query(`SELECT e.person AS pessoa, max(e.user_id) AS usuario, count(*)::int AS eventos, max(e."timestamp") AS ultima_vez FROM analytics.events_people e
    WHERE e.property_id = $1 AND e.group_id = $2 GROUP BY 1 ORDER BY 4 DESC LIMIT 100`, [propertyId, id])
  if (!g && !pessoas.length) throw new AnalyticsError('Conta não encontrada.', 404)
  const eventos = await db.query(`SELECT e."timestamp" AS quando, e.event AS evento, e.path AS pagina, e.person AS pessoa FROM analytics.events_people e
    WHERE e.property_id = $1 AND e.group_id = $2 ORDER BY e."timestamp" DESC LIMIT 200`, [propertyId, id])
  const semanas = await db.query(`SELECT to_char(date_trunc('week', e."timestamp" AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS semana, count(DISTINCT e.person)::int AS pessoas, count(*)::int AS eventos
    FROM analytics.events_people e WHERE e.property_id = $1 AND e.group_id = $2 AND e."timestamp" >= now() - interval '12 weeks' GROUP BY 1 ORDER BY 1`, [propertyId, id])
  return { conta: id, nome: g?.name ?? null, dados: g?.props ?? {}, primeira_vez: g?.first_seen ?? null, pessoas, eventos, semanas }
}

// ---------------------------------------------------------------- editor SQL

/**
 * Roda um SELECT da pessoa sobre `eventos` (os eventos do site, já com a coluna person) e `contas`. Roda no papel
 * analytics_sql (só lê eventos, identidades e contas, com as regras de acesso da empresa), em transação só de leitura,
 * com 15 s de teto e no máximo 1000 linhas devolvidas.
 */
export async function rodarSql(ctx: Contexto, propertyId: string, texto: string) {
  // Transação só de leitura desde o início, como a pessoa (as regras de acesso valem).
  const client = await getPool().connect()
  const db: Db = { query: async (q, p) => (await client.query(q, p)).rows }
  try {
    await client.query('BEGIN READ ONLY')
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ctx.userId, role: 'authenticated', o: { id: ctx.orgId } })])
    await client.query("SELECT set_config('role', 'authenticated', true)")
    return await rodarSqlEm(db, propertyId, texto)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
  }
}

/**
 * O mesmo, dentro de uma transação que já roda como a pessoa (o conector): num ponto de salvamento que sempre volta
 * atrás, no papel analytics_sql (só lê eventos, identidades e contas) e sem caminho de busca.
 */
export async function rodarSqlEm(db: Db, propertyId: string, texto: string) {
  const sql = texto.trim().replace(/;+\s*$/, '')
  if (!sql) throw new AnalyticsError('Escreva a consulta.')
  if (sql.length > 20000) throw new AnalyticsError('Consulta grande demais.')
  if (/;/.test(sql.replace(/'(?:[^']|'')*'/g, ''))) throw new AnalyticsError('Uma consulta por vez (sem ";").')
  if (!/^(select|with)\b/i.test(sql)) throw new AnalyticsError('Só consultas de leitura (SELECT ou WITH).')
  if (!/^[0-9a-f-]{36}$/i.test(propertyId)) throw new AnalyticsError('Site inválido.')
  const base = `eventos AS (SELECT * FROM analytics.events_people WHERE property_id = '${propertyId}'::uuid), contas AS (SELECT group_id AS conta, name AS nome, props AS dados, first_seen FROM analytics.groups WHERE property_id = '${propertyId}'::uuid)`
  const final = /^with\b/i.test(sql) ? sql.replace(/^with\s+(recursive\s+)?/i, (_m, r) => `WITH ${r ?? ''}${base}, `) : `WITH ${base} ${sql}`
  const inicio = Date.now()
  await db.query('SAVEPOINT otto_sql')
  try {
    await db.query("SET LOCAL statement_timeout = '15s'")
    await db.query('SET LOCAL role analytics_sql')
    await db.query("SET LOCAL search_path = ''")
    const linhas = await db.query<Record<string, unknown>>(final)
    return { colunas: linhas[0] ? Object.keys(linhas[0]) : [], linhas: linhas.slice(0, 1000), total: linhas.length, cortado: linhas.length > 1000, ms: Date.now() - inicio }
  } catch (e) {
    const err = e as { code?: string; message?: string }
    if (err.code === '57014') throw new AnalyticsError('A consulta passou de 15 segundos.')
    if (err.code === '42501') throw new AnalyticsError('Sem acesso: no SQL só dá para ler eventos e contas.')
    if (err.code === '25006') throw new AnalyticsError('Só consultas de leitura.')
    if (err.code && /^(42|22|21|0A|2B)/.test(err.code)) throw new AnalyticsError(`Erro no SQL: ${err.message?.slice(0, 300)}`)
    throw e
  } finally {
    // Sempre volta atrás: desfaz o papel, o tempo e qualquer coisa que a consulta tenha tentado mudar.
    // (ROLLBACK TO SAVEPOINT também desfaz os SET LOCAL de papel, tempo e caminho.)
    await db.query('ROLLBACK TO SAVEPOINT otto_sql').catch(() => undefined)
  }
}

// ---------------------------------------------------------------- barra sobre o site

const segredo = () => createHmac('sha256', process.env.ANALYTICS_BARRA_SEGREDO || process.env.SUPABASE_DB_URL || 'local').update('otto-barra').digest()
/** Um token de 2 horas para abrir a barra no site (quem gera precisa poder alterar o site). */
export function tokenBarra(propertyId: string, agora = Date.now()) {
  const corpo = Buffer.from(JSON.stringify({ p: propertyId, e: agora + 2 * 3600000 })).toString('base64url')
  return `${corpo}.${createHmac('sha256', segredo()).update(corpo).digest('base64url')}`
}
export function lerTokenBarra(token: string) {
  const [corpo, assinatura] = token.split('.')
  if (!corpo || !assinatura) return null
  const certo = createHmac('sha256', segredo()).update(corpo).digest()
  const veio = Buffer.from(assinatura, 'base64url')
  if (veio.length !== certo.length || !timingSafeEqual(veio, certo)) return null
  try { const d = JSON.parse(Buffer.from(corpo, 'base64url').toString()) as { p: string; e: number }; return d.e > Date.now() && /^[0-9a-f-]{36}$/i.test(d.p) ? d.p : null } catch { return null }
}
/** O que a barra mostra numa página: o mapa de calor dos últimos 30 dias (computador ou celular) e as ações dela. */
export async function dadosBarra(propertyId: string, pagina: string, aparelho: 'desktop' | 'mobile' | 'tablet') {
  return doServidor(async db => ({
    mapa: await mapaDeCalor(db, propertyId, { pagina, aparelho, de: new Date(Date.now() - 30 * 86400000), ate: new Date() }),
    acoes: await db.query('SELECT id, evento, seletor, pagina, texto FROM analytics.actions WHERE property_id = $1 ORDER BY created_at', [propertyId]),
  }))
}
export const acaoSchema = z.object({ evento: z.string().regex(/^[A-Za-z0-9_.:\- ]{1,120}$/, 'Nome de evento: letras, números, espaço, _ . : -'), seletor: z.string().min(1).max(300),
  pagina: z.string().max(500).nullable().default(null), texto: z.string().max(120).nullable().default(null) }).strict()
export async function criarAcaoDaBarra(propertyId: string, a: z.infer<typeof acaoSchema>) {
  return doServidor(async db => (await db.query(`INSERT INTO analytics.actions (workspace_id, property_id, evento, seletor, pagina, texto, created_by)
    SELECT workspace_id, id, $2, $3, $4, $5, 'barra' FROM analytics.properties WHERE id = $1
    ON CONFLICT (property_id, seletor, pagina) DO UPDATE SET evento = excluded.evento, texto = excluded.texto RETURNING id, evento, seletor, pagina`, [propertyId, a.evento, a.seletor, a.pagina, a.texto]))[0])
}

// ---------------------------------------------------------------- erros do site

export async function erros(db: Db, propertyId: string, de: Date, ate: Date) {
  return db.query(`SELECT md5(COALESCE(e.properties ->> 'mensagem', '') || '|' || COALESCE(e.properties ->> 'arquivo', '')) AS id,
      max(e.properties ->> 'mensagem') AS mensagem, max(e.properties ->> 'arquivo') AS arquivo, max(e.properties ->> 'tipo') AS tipo,
      count(*)::int AS vezes, count(DISTINCT e.person)::int AS pessoas, count(DISTINCT e.session_id)::int AS sessoes, min(e."timestamp") AS primeira_vez, max(e."timestamp") AS ultima_vez,
      (array_agg(e.path ORDER BY e."timestamp" DESC))[1] AS pagina, (array_agg(e.browser ORDER BY e."timestamp" DESC))[1] AS navegador,
      (array_agg(e.properties ->> 'pilha' ORDER BY e."timestamp" DESC))[1] AS pilha, (array_agg(DISTINCT e.session_id) FILTER (WHERE e.session_id IS NOT NULL))[1:20] AS sessoes_ids
    FROM analytics.events_people e WHERE e.property_id = $1 AND e.event = '$erro' AND e."timestamp" >= $2 AND e."timestamp" < $3
    GROUP BY 1 ORDER BY vezes DESC LIMIT 100`, [propertyId, de.toISOString(), ate.toISOString()])
}
/** Quantas vezes cada erro aconteceu por dia (para o gráfico de cada erro). */
export async function errosPorDia(db: Db, propertyId: string, de: Date, ate: Date) {
  return db.query<{ id: string; dia: string; n: number }>(`SELECT md5(COALESCE(e.properties ->> 'mensagem', '') || '|' || COALESCE(e.properties ->> 'arquivo', '')) AS id,
      to_char(e."timestamp" AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS dia, count(*)::int AS n
    FROM analytics.events e WHERE e.property_id = $1 AND e.event = '$erro' AND e."timestamp" >= $2 AND e."timestamp" < $3 GROUP BY 1, 2 ORDER BY 2`, [propertyId, de.toISOString(), ate.toISOString()])
}

// ---------------------------------------------------------------- explorações (GA): sobreposição e previsão

/** Sobreposição de até 3 segmentos (cada um uma lista de filtros): quantas pessoas em cada combinação. */
export async function sobreposicao(db: Db, propertyId: string, segmentos: Filtro[][], de: Date, ate: Date) {
  if (segmentos.length < 2 || segmentos.length > 3) throw new AnalyticsError('Escolha 2 ou 3 segmentos.')
  const q = new Sql(), prop = q.p(propertyId), pDe = q.p(de.toISOString()), pAte = q.p(ate.toISOString())
  const flags = segmentos.map((fs, i) => `bool_or(${fs.length ? fs.map(f => filtroSql(f, q, prop, new Map())).join(' AND ') : 'TRUE'}) AS s${i}`).join(', ')
  const rows = await db.query<Record<string, boolean | number>>(`SELECT ${segmentos.map((_, i) => `s${i}`).join(', ')}, count(*)::int AS n FROM (
      SELECT e.person, ${flags} FROM analytics.events_people e WHERE e.property_id = ${prop} AND e."timestamp" >= ${pDe} AND e."timestamp" < ${pAte} GROUP BY e.person) x
    GROUP BY ${segmentos.map((_, i) => `s${i}`).join(', ')}`, q.params)
  const regioes = rows.filter(r => segmentos.some((_, i) => r[`s${i}`])).map(r => ({ segmentos: segmentos.map((_, i) => i).filter(i => r[`s${i}`]), pessoas: Number(r.n) }))
  const total = (i: number) => regioes.filter(r => r.segmentos.includes(i)).reduce((n, r) => n + r.pessoas, 0)
  return { totais: segmentos.map((_, i) => total(i)), regioes: regioes.sort((a, b) => b.segmentos.length - a.segmentos.length || b.pessoas - a.pessoas) }
}
export const segmentosSchema = z.array(z.array(filtro).max(5)).min(2).max(3)

/**
 * Previsão de compra nos próximos 7 dias: as pessoas ativas nos últimos 28 dias, agrupadas pelo que fizeram (viu
 * produto, pôs no carrinho, começou a pagar, quantas sessões, se já comprou), recebem a taxa de compra que o mesmo
 * grupo teve no mês anterior (quem estava igual há 35–7 dias e comprou nos 7 dias seguintes). Simples e explicável.
 */
export async function previsaoCompra(db: Db, propertyId: string) {
  const perfil = (ini: string, fim: string) => `SELECT e.person,
      bool_or(e.event = 'ver_produto') AS produto, bool_or(e.event = 'adicionar_carrinho') AS carrinho, bool_or(e.event = 'iniciar_checkout') AS checkout,
      bool_or(e.event = 'compra') AS comprou, LEAST(count(DISTINCT e.session_id), 3)::int AS sessoes
    FROM analytics.events_people e WHERE e.property_id = $1 AND e."timestamp" >= now() - interval '${ini}' AND e."timestamp" < now() - interval '${fim}' GROUP BY e.person`
  const grupos = await db.query<{ chave: string; pessoas: number; compraram: number }>(`WITH antes AS (${perfil('35 days', '7 days')}),
      depois AS (SELECT DISTINCT e.person FROM analytics.events_people e WHERE e.property_id = $1 AND e.event = 'compra' AND e."timestamp" >= now() - interval '7 days')
    SELECT concat_ws(':', a.produto, a.carrinho, a.checkout, a.comprou, a.sessoes) AS chave, count(*)::int AS pessoas, count(d.person)::int AS compraram
    FROM antes a LEFT JOIN depois d ON d.person = a.person GROUP BY 1`, [propertyId])
  const taxa = new Map(grupos.map(g => [g.chave, { pessoas: g.pessoas, taxa: (g.compraram + 0.1) / (g.pessoas + 1) }]))
  const geral = grupos.reduce((a, g) => ({ p: a.p + g.pessoas, c: a.c + g.compraram }), { p: 0, c: 0 })
  const base = (geral.c + 0.1) / (geral.p + 1)
  const atuais = await db.query<{ person: string; produto: boolean; carrinho: boolean; checkout: boolean; comprou: boolean; sessoes: number; ultima: string }>(`SELECT p.*, (SELECT max(e."timestamp") FROM analytics.events_people e
      WHERE e.property_id = $1 AND e.person = p.person) AS ultima FROM (${perfil('28 days', '0 days')}) p`, [propertyId])
  const pessoas = atuais.map(a => {
    const t = taxa.get([a.produto, a.carrinho, a.checkout, a.comprou, a.sessoes].join(':'))
    const chance = t && t.pessoas >= 3 ? t.taxa : base
    const sinais = [a.checkout && 'começou a pagar', a.carrinho && 'pôs no carrinho', a.produto && 'viu produto', a.comprou && 'já comprou', a.sessoes >= 2 && `${a.sessoes >= 3 ? '3+' : 2} visitas`].filter(Boolean) as string[]
    return { pessoa: a.person, chance: Math.round(chance * 1000) / 10, sinais, ultima_vez: a.ultima }
  }).sort((a, b) => b.chance - a.chance)
  const faixa = (min: number, max: number) => pessoas.filter(p => p.chance >= min && p.chance < max).length
  return { base_pct: Math.round(base * 1000) / 10, historico: geral, faixas: { alta: faixa(20, 101), media: faixa(5, 20), baixa: faixa(0, 5) }, pessoas: pessoas.slice(0, 100) }
}
