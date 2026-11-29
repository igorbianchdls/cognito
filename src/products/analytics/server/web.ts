// O "web analytics" (o lado do Google Analytics): números de visitas por sessão, com canal, engajamento, novos e
// recorrentes, páginas com tempo engajado, buscas internas, links externos e downloads, cidades, e-commerce, atribuição
// e tempo real. Valem para um site ou para vários (todos os da empresa), com filtros de segmento. Roda como a pessoa.
import type { Filtro } from '../shared/consulta'
import { canalSql, filtroSql, Sql, TZ } from './motor'
import { AnalyticsError, type Db } from './pg'

const VALOR = `(CASE WHEN e.properties ->> 'valor' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (e.properties ->> 'valor')::numeric END)`
const ORIGEM = `COALESCE(e.utm_source, e.referrer_host, '(direto)')`
/** Eventos de loja que o otto.js manda com otto.produto / otto.carrinho / otto.checkout / otto.compra. */
export const LOJA = { produto: 'ver_produto', carrinho: 'adicionar_carrinho', checkout: 'iniciar_checkout', compra: 'compra' } as const

export type Escopo = { ids: string[]; de: Date; ate: Date; filtros?: Filtro[] }

/** Onde: os sites, o período e os filtros de segmento (sem coorte: os campos fixos e as propriedades). */
function onde(q: Sql, x: Escopo) {
  // Os sites primeiro: na primeira chamada eles ficam em $1, que as subconsultas de "novo ou recorrente" usam.
  const base = `e.property_id = ANY(${q.p(x.ids)}::uuid[]) AND e."timestamp" >= ${q.p(x.de.toISOString())} AND e."timestamp" < ${q.p(x.ate.toISOString())}`
  return base + (x.filtros ?? []).filter(f => f.campo !== 'coorte').map(f => ` AND ${filtroSql(f, q, '', new Map())}`).join('')
}

/** Uma linha por sessão: quem, quando, canal e origem da primeira página, páginas, tempo engajado, compras e receita. */
function sessoes(q: Sql, x: Escopo) {
  return `sess AS (
    SELECT e.session_id, min(e.person) AS person, min(e."timestamp") AS inicio, max(e."timestamp") AS fim,
      (count(*) FILTER (WHERE e.event = '$pageview'))::int AS paginas,
      COALESCE((array_agg(${canalSql('e')} ORDER BY e."timestamp") FILTER (WHERE e.event = '$pageview'))[1], 'Direto') AS canal,
      COALESCE((array_agg(${ORIGEM} ORDER BY e."timestamp") FILTER (WHERE e.event = '$pageview'))[1], '(direto)') AS origem,
      (array_agg(e.utm_campaign ORDER BY e."timestamp") FILTER (WHERE e.event = '$pageview'))[1] AS campanha,
      (array_agg(e.path ORDER BY e."timestamp") FILTER (WHERE e.event = '$pageview'))[1] AS entrada,
      COALESCE(sum((e.properties ->> 'engajado_ms')::numeric) FILTER (WHERE e.event = '$pageleave' AND e.properties ->> 'engajado_ms' ~ '^[0-9]+$'), 0) / 1000 AS engajado_s,
      (count(*) FILTER (WHERE e.event = '${LOJA.compra}'))::int AS compras,
      COALESCE(sum(${VALOR}) FILTER (WHERE e.event = '${LOJA.compra}'), 0) AS receita
    FROM analytics.events_people e WHERE ${onde(q, x)} AND e.session_id IS NOT NULL GROUP BY e.session_id)`
}
/**
 * A primeira vez de cada pessoa do período (até 400 dias para trás), calculada uma vez: a sessão é de alguém novo quando
 * a primeira vez dessa pessoa é o começo dela. ($1 são os sites: o primeiro parâmetro de toda consulta daqui.)
 */
const PRIMEIRA = `prim AS (SELECT p.person, min(p."timestamp") AS t0 FROM analytics.events_people p
  WHERE p.property_id = ANY($1::uuid[]) AND p."timestamp" >= now() - interval '400 days' AND p.person IN (SELECT person FROM sess) GROUP BY p.person)`
/** Engajada como no GA: 10 s ou mais (aba visível), duas páginas ou mais, ou uma compra. */
const ENGAJADA = `(s.engajado_s >= 10 OR s.paginas >= 2 OR s.compras > 0 OR extract(epoch FROM s.fim - s.inicio) >= 10)`
const pct = (a: string, b: string) => `round(100.0 * (${a}) / nullif(${b}, 0), 1)::float8`

/** Termo da busca interna no endereço (?q=, ?s=, ?busca=…). */
const BUSCA = `substring(e.url from '[?&](?:q|s|search|busca|query|termo|pesquisa|k)=([^&#]+)')`
const decodificar = (t: string) => { try { return decodeURIComponent(t.replace(/\+/g, ' ')).trim().toLowerCase() } catch { return t.replace(/\+/g, ' ').trim().toLowerCase() } }

export async function relatorio(db: Db, nome: string, x: Escopo, o: { evento?: string; modelo?: string; conversao?: string } = {}): Promise<unknown[]> {
  const q = new Sql()
  switch (nome) {
    case 'resumo': return db.query(`SELECT to_char(date_trunc('day', e."timestamp" AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS dia, count(DISTINCT e.person)::int AS visitantes,
      count(DISTINCT e.session_id)::int AS sessoes, (count(*) FILTER (WHERE e.event = '$pageview'))::int AS paginas FROM analytics.events_people e WHERE ${onde(q, x)} GROUP BY 1 ORDER BY 1`, q.params)
    case 'totais': return db.query(`WITH ${sessoes(q, x)},
      ${PRIMEIRA},
      novos AS (SELECT s.session_id, pr.t0 >= s.inicio AS novo FROM sess s JOIN prim pr USING (person))
      SELECT (SELECT count(DISTINCT e.person)::int FROM analytics.events_people e WHERE ${onde(q, x)}) AS visitantes,
        count(*)::int AS sessoes, COALESCE(sum(s.paginas), 0)::int AS paginas,
        round(avg(s.paginas) FILTER (WHERE s.paginas > 0), 1)::float8 AS paginas_por_sessao,
        ${pct('count(*) FILTER (WHERE s.paginas = 1 AND NOT ' + ENGAJADA + ')', 'count(*)')} AS rejeicao,
        round(avg(extract(epoch FROM s.fim - s.inicio)))::int AS duracao_media_s,
        (count(*) FILTER (WHERE ${ENGAJADA}))::int AS engajadas, ${pct(`count(*) FILTER (WHERE ${ENGAJADA})`, 'count(*)')} AS taxa_engajamento,
        round(avg(GREATEST(s.engajado_s, 0)))::int AS tempo_engajado_s,
        (count(*) FILTER (WHERE n.novo))::int AS sessoes_novas, (count(*) FILTER (WHERE NOT n.novo))::int AS sessoes_recorrentes,
        COALESCE(sum(s.compras), 0)::int AS compras, COALESCE(sum(s.receita), 0)::float8 AS receita
      FROM sess s JOIN novos n USING (session_id)`, q.params)
    case 'canais': return db.query(`WITH ${sessoes(q, x)} SELECT s.canal, count(DISTINCT s.person)::int AS visitantes, count(*)::int AS sessoes,
        ${pct(`count(*) FILTER (WHERE ${ENGAJADA})`, 'count(*)')} AS taxa_engajamento, round(avg(s.engajado_s))::int AS tempo_engajado_s,
        (count(*) FILTER (WHERE s.compras > 0))::int AS conversoes, COALESCE(sum(s.receita), 0)::float8 AS receita
      FROM sess s GROUP BY 1 ORDER BY sessoes DESC`, q.params)
    case 'origens': return db.query(`WITH ${sessoes(q, x)} SELECT s.origem, max(s.canal) AS canal, count(DISTINCT s.person)::int AS visitantes, count(*)::int AS sessoes,
        ${pct(`count(*) FILTER (WHERE ${ENGAJADA})`, 'count(*)')} AS taxa_engajamento, (count(*) FILTER (WHERE s.compras > 0))::int AS conversoes, COALESCE(sum(s.receita), 0)::float8 AS receita
      FROM sess s GROUP BY 1 ORDER BY sessoes DESC LIMIT 30`, q.params)
    case 'campanhas': return db.query(`WITH ${sessoes(q, x)} SELECT s.campanha, s.origem, count(DISTINCT s.person)::int AS visitantes, count(*)::int AS sessoes,
        (count(*) FILTER (WHERE s.compras > 0))::int AS conversoes, COALESCE(sum(s.receita), 0)::float8 AS receita
      FROM sess s WHERE s.campanha IS NOT NULL GROUP BY 1, 2 ORDER BY sessoes DESC LIMIT 30`, q.params)
    case 'paginas': return db.query(`WITH pv AS (SELECT e.path, e.person, e.session_id, LEAD(e.path) OVER (PARTITION BY e.session_id ORDER BY e."timestamp") AS seguinte
        FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event = '$pageview' AND e.path IS NOT NULL),
      eng AS (SELECT e.path, avg((e.properties ->> 'engajado_ms')::numeric) / 1000 AS s FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event = '$pageleave'
        AND e.properties ->> 'engajado_ms' ~ '^[0-9]+$' GROUP BY 1)
      SELECT pv.path AS pagina, count(*)::int AS visualizacoes, count(DISTINCT pv.person)::int AS visitantes, round(max(eng.s))::int AS tempo_engajado_s,
        ${pct('count(*) FILTER (WHERE pv.seguinte IS NULL)', 'count(*)')} AS taxa_saida
      FROM pv LEFT JOIN eng ON eng.path = pv.path GROUP BY 1 ORDER BY 2 DESC LIMIT 30`, q.params)
    case 'entradas': return db.query(`WITH ${sessoes(q, x)} SELECT s.entrada AS pagina, count(*)::int AS sessoes, ${pct(`count(*) FILTER (WHERE ${ENGAJADA})`, 'count(*)')} AS taxa_engajamento
      FROM sess s WHERE s.entrada IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 30`, q.params)
    case 'aparelhos': {
      const w = onde(q, x)
      return db.query(`SELECT 'aparelho' AS tipo, COALESCE(e.device, 'outro') AS nome, count(DISTINCT e.person)::int AS visitantes FROM analytics.events_people e WHERE ${w} GROUP BY 2
        UNION ALL SELECT 'navegador', COALESCE(e.browser, 'Outro'), count(DISTINCT e.person)::int FROM analytics.events_people e WHERE ${w} GROUP BY 2
        UNION ALL SELECT 'sistema', COALESCE(e.os, 'Outro'), count(DISTINCT e.person)::int FROM analytics.events_people e WHERE ${w} GROUP BY 2
        UNION ALL SELECT 'pais', COALESCE(e.country, '—'), count(DISTINCT e.person)::int FROM analytics.events_people e WHERE ${w} GROUP BY 2
        UNION ALL SELECT 'idioma', COALESCE(split_part(e.language, '-', 1), '—'), count(DISTINCT e.person)::int FROM analytics.events_people e WHERE ${w} GROUP BY 2 ORDER BY 1, 3 DESC`, q.params)
    }
    case 'cidades': return db.query(`SELECT COALESCE(e.city, '(não informada)') AS cidade, max(e.region) AS regiao, max(e.country) AS pais, count(DISTINCT e.person)::int AS visitantes,
        count(DISTINCT e.session_id)::int AS sessoes FROM analytics.events_people e WHERE ${onde(q, x)} GROUP BY 1 ORDER BY 4 DESC LIMIT 30`, q.params)
    case 'novos': return db.query(`WITH ${sessoes(q, x)},
      ${PRIMEIRA},
      n AS (SELECT s.*, pr.t0 >= s.inicio AS novo FROM sess s JOIN prim pr USING (person)),
      f AS (SELECT person, count(*) AS vezes FROM sess GROUP BY 1)
      SELECT 'tipo' AS grupo, CASE WHEN novo THEN 'Novos' ELSE 'Recorrentes' END AS nome, count(DISTINCT person)::int AS visitantes, count(*)::int AS sessoes,
        ${pct(`count(*) FILTER (WHERE ${ENGAJADA.replace(/s\./g, 'n.')})`, 'count(*)')} AS taxa_engajamento, (count(*) FILTER (WHERE compras > 0))::int AS conversoes FROM n GROUP BY 2
      UNION ALL SELECT 'frequencia', CASE WHEN vezes = 1 THEN '1 sessão' WHEN vezes = 2 THEN '2 sessões' WHEN vezes <= 4 THEN '3–4 sessões' WHEN vezes <= 9 THEN '5–9 sessões' ELSE '10 ou mais' END,
        count(*)::int, sum(vezes)::int, NULL, NULL FROM f GROUP BY 2 ORDER BY 1, 2`, q.params)
    case 'buscas': {
      const rows = await db.query<{ termo: string; vezes: number; pessoas: number }>(`SELECT ${BUSCA} AS termo, count(*)::int AS vezes, count(DISTINCT e.person)::int AS pessoas
        FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event = '$pageview' AND ${BUSCA} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 200`, q.params)
      const m = new Map<string, { termo: string; vezes: number; pessoas: number }>()
      for (const r of rows) { const t = decodificar(r.termo); if (!t) continue; const a = m.get(t) ?? { termo: t, vezes: 0, pessoas: 0 }; a.vezes += r.vezes; a.pessoas += r.pessoas; m.set(t, a) }
      return [...m.values()].sort((a, b) => b.vezes - a.vezes).slice(0, 30)
    }
    case 'saidas': return db.query(`SELECT CASE WHEN e.event = '$download' THEN 'download' ELSE 'link' END AS tipo,
        COALESCE(e.properties ->> 'arquivo', e.properties ->> 'dominio', '—') AS nome, max(e.properties ->> 'url') AS url, count(*)::int AS cliques, count(DISTINCT e.person)::int AS pessoas
      FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event IN ('$download', '$link_externo') GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 40`, q.params)
    case 'eventos': return db.query(`SELECT e.event AS evento, count(*)::int AS total, count(DISTINCT e.person)::int AS visitantes, max(e."timestamp") AS ultimo
      FROM analytics.events_people e WHERE ${onde(q, x)} GROUP BY 1 ORDER BY 2 DESC LIMIT 50`, q.params)
    case 'ao-vivo': {
      const w = onde(q, x)
      return db.query(`SELECT e."timestamp" AS quando, e.event AS evento, e.path AS pagina, e.distinct_id AS visitante, e.user_id AS usuario, e.person AS pessoa,
        e.country AS pais, e.city AS cidade, e.device AS aparelho, e.browser AS navegador, COALESCE(e.utm_source, e.referrer_host) AS origem, e.session_id AS sessao, e.properties::text AS propriedades
        FROM analytics.events_people e WHERE ${w} AND (${q.p(o.evento ?? '')} = '' OR e.event = $${q.params.length}) ORDER BY e."timestamp" DESC LIMIT 100`, q.params)
    }
    case 'agora': return db.query(`SELECT count(DISTINCT e.person)::int AS pessoas FROM analytics.events_people e WHERE e.property_id = ANY(${q.p(x.ids)}::uuid[]) AND e."timestamp" >= now() - interval '5 minutes'`, q.params)
    case 'tempo-real': {
      const ids = q.p(x.ids)
      const base = `e.property_id = ANY(${ids}::uuid[]) AND e."timestamp" >= now() - interval '30 minutes'`
      const [minutos, paginas, canais, eventos, lugares, agora] = [
        await db.query(`SELECT 29 - floor(extract(epoch FROM date_trunc('minute', now()) - date_trunc('minute', e."timestamp")) / 60)::int AS minuto, count(DISTINCT e.person)::int AS pessoas,
          count(*)::int AS eventos FROM analytics.events_people e WHERE ${base} GROUP BY 1 ORDER BY 1`, q.params),
        await db.query(`SELECT e.path AS pagina, count(DISTINCT e.person)::int AS pessoas, count(*)::int AS visualizacoes FROM analytics.events_people e WHERE ${base} AND e.event = '$pageview' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, q.params),
        await db.query(`SELECT ${canalSql('e')} AS canal, count(DISTINCT e.person)::int AS pessoas FROM analytics.events_people e WHERE ${base} AND e.event = '$pageview' GROUP BY 1 ORDER BY 2 DESC`, q.params),
        await db.query(`SELECT e.event AS evento, count(*)::int AS total FROM analytics.events_people e WHERE ${base} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, q.params),
        await db.query(`SELECT COALESCE(e.city, e.region, e.country, '—') AS lugar, max(e.country) AS pais, count(DISTINCT e.person)::int AS pessoas FROM analytics.events_people e WHERE ${base} GROUP BY 1 ORDER BY 3 DESC LIMIT 10`, q.params),
        await db.query(`SELECT count(DISTINCT e.person)::int AS pessoas FROM analytics.events_people e WHERE e.property_id = ANY(${ids}::uuid[]) AND e."timestamp" >= now() - interval '5 minutes'`, q.params),
      ]
      return [{ minutos, paginas, canais, eventos, lugares, agora: (agora[0] as { pessoas: number } | undefined)?.pessoas ?? 0 }]
    }
    // ---------- e-commerce ----------
    case 'loja': return db.query(`WITH ${sessoes(q, x)}, c AS (SELECT DISTINCT ON (COALESCE(e.properties ->> 'pedido', e.event_id::text)) ${VALOR} AS valor, e.person
        FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event = '${LOJA.compra}' ORDER BY COALESCE(e.properties ->> 'pedido', e.event_id::text), e."timestamp")
      SELECT (SELECT count(*)::int FROM c) AS pedidos, (SELECT COALESCE(sum(valor), 0)::float8 FROM c) AS receita, (SELECT round(avg(valor), 2)::float8 FROM c) AS ticket_medio,
        (SELECT count(DISTINCT person)::int FROM c) AS compradores, ${pct('count(*) FILTER (WHERE s.compras > 0)', 'count(*)')} AS taxa_conversao FROM sess s`, q.params)
    case 'produtos': return db.query(`WITH itens AS (
        SELECT e.event, e.person, COALESCE(i ->> 'nome', i ->> 'id', '—') AS produto, CASE WHEN i ->> 'quantidade' ~ '^[0-9]+$' THEN (i ->> 'quantidade')::int ELSE 1 END AS qtd,
          CASE WHEN i ->> 'preco' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (i ->> 'preco')::numeric END AS preco
        FROM analytics.events_people e, jsonb_array_elements(CASE WHEN jsonb_typeof(e.properties -> 'itens') = 'array' THEN e.properties -> 'itens' ELSE '[]'::jsonb END) i
        WHERE ${onde(q, x)} AND e.event IN ('${LOJA.produto}', '${LOJA.carrinho}', '${LOJA.checkout}', '${LOJA.compra}'))
      SELECT produto, (count(DISTINCT person) FILTER (WHERE event = '${LOJA.produto}'))::int AS visualizacoes, (count(DISTINCT person) FILTER (WHERE event = '${LOJA.carrinho}'))::int AS carrinho,
        COALESCE(sum(qtd) FILTER (WHERE event = '${LOJA.compra}'), 0)::int AS vendidos, COALESCE(sum(qtd * preco) FILTER (WHERE event = '${LOJA.compra}'), 0)::float8 AS receita
      FROM itens GROUP BY 1 ORDER BY receita DESC, visualizacoes DESC LIMIT 30`, q.params)
    // ---------- atribuição ----------
    case 'atribuicao': case 'caminhos-canais': {
      const conversao = o.conversao || LOJA.compra, modelo = o.modelo ?? 'ultimo'
      if (!['primeiro', 'ultimo', 'linear'].includes(modelo)) throw new AnalyticsError('Modelo inválido.')
      const amplo = { ...x, de: new Date(x.de.getTime() - 30 * 86400000), filtros: [] }
      const sql = `WITH ${sessoes(q, amplo)},
        conv AS (SELECT e.event_id, e.person, e."timestamp" AS ts, COALESCE(${VALOR}, 0) AS valor FROM analytics.events_people e WHERE ${onde(q, x)} AND e.event = ${q.p(conversao)}),
        toques AS (SELECT c.event_id, c.valor, s.canal, s.inicio,
            row_number() OVER (PARTITION BY c.event_id ORDER BY s.inicio) AS n, count(*) OVER (PARTITION BY c.event_id) AS t,
            row_number() OVER (PARTITION BY c.event_id ORDER BY (s.canal = 'Direto'), s.inicio DESC) AS u
          FROM conv c JOIN sess s ON s.person = c.person AND s.inicio <= c.ts AND s.inicio >= c.ts - interval '30 days')`
      if (nome === 'caminhos-canais') return db.query(`${sql},
        seq AS (SELECT event_id, canal, inicio, lag(canal) OVER (PARTITION BY event_id ORDER BY inicio) AS antes FROM toques)
        SELECT caminho, count(*)::int AS conversoes, round(avg(passos), 1)::float8 AS toques FROM (
          SELECT event_id, string_agg(canal, ' → ' ORDER BY inicio) AS caminho, count(*) AS passos FROM seq WHERE antes IS DISTINCT FROM canal GROUP BY 1) p
        GROUP BY 1 ORDER BY 2 DESC LIMIT 20`, q.params)
      const credito = modelo === 'primeiro' ? 'CASE WHEN n = 1 THEN 1 ELSE 0 END' : modelo === 'ultimo' ? 'CASE WHEN u = 1 THEN 1 ELSE 0 END' : '1.0 / t'
      return db.query(`${sql}
        SELECT canal, round(sum(${credito}), 2)::float8 AS conversoes, round(sum(${credito} * valor), 2)::float8 AS receita
        FROM toques GROUP BY 1 HAVING sum(${credito}) > 0 ORDER BY 2 DESC`, q.params)
    }
    default: throw new AnalyticsError('Relatório desconhecido.')
  }
}
