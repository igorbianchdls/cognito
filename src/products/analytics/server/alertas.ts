// Alertas: todo dia o servidor compara o dia anterior (horário de Brasília) com a média dos 7 dias antes dele, ou com um
// valor fixo, e grava um disparo quando a regra bate (no máximo um por alerta e dia). As telas mostram os disparos.
import { AnalyticsError, doServidor, type Db } from './pg'

type Alerta = { id: string; workspace_id: string; property_id: string; name: string; metrica: string; evento: string | null; condicao: string; valor: number }
const ROTULO: Record<string, string> = { visitantes: 'visitantes', sessoes: 'sessões', paginas: 'páginas vistas', evento: 'eventos', receita: 'receita' }

/** O valor de uma métrica por dia, nos 8 dias até `dia` (inclusive), em Brasília. */
async function porDia(db: Db, a: Alerta, dia: string) {
  const expr = a.metrica === 'visitantes' ? 'count(DISTINCT e.person)' : a.metrica === 'sessoes' ? 'count(DISTINCT e.session_id)'
    : a.metrica === 'paginas' ? "count(*) FILTER (WHERE e.event = '$pageview')" : a.metrica === 'evento' ? 'count(*) FILTER (WHERE e.event = $3)'
      : "COALESCE(sum(CASE WHEN e.properties ->> 'valor' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (e.properties ->> 'valor')::numeric END) FILTER (WHERE e.event = 'compra'), 0)"
  const rows = await db.query<{ d: string; v: string }>(`SELECT to_char(g, 'YYYY-MM-DD') AS d, COALESCE((SELECT ${expr} FROM analytics.events_people e
      WHERE e.property_id = $1 AND e."timestamp" >= (g AT TIME ZONE 'America/Sao_Paulo') AND e."timestamp" < ((g + interval '1 day') AT TIME ZONE 'America/Sao_Paulo')), 0)::text AS v
    FROM generate_series(($2::date - 7)::timestamp, $2::date::timestamp, interval '1 day') g ORDER BY g`, [a.property_id, dia, ...(a.metrica === 'evento' ? [a.evento ?? ''] : [])])
  return rows.map(r => Number(r.v))
}

/** Verifica os alertas ativos (de um site, ou de todos) para `dia` e grava os disparos novos. */
export async function verificarAlertas(dia = ontemEmBrasilia(), propertyId?: string) {
  return doServidor(async db => {
    const alertas = await db.query<Alerta>(`SELECT id, workspace_id, property_id, name, metrica, evento, condicao, valor::float8 AS valor FROM analytics.alerts
      WHERE ativo AND ($1::uuid IS NULL OR property_id = $1)`, [propertyId ?? null])
    let disparos = 0
    for (const a of alertas) {
      const serie = await porDia(db, a, dia)
      const atual = serie[serie.length - 1], antes = serie.slice(0, -1), media = antes.reduce((x, y) => x + y, 0) / (antes.length || 1)
      const variacao = media ? (atual - media) / media * 100 : null
      const bate = a.condicao === 'abaixo' ? atual < a.valor : a.condicao === 'acima' ? atual > a.valor
        : a.condicao === 'cai' ? variacao != null && variacao <= -a.valor : variacao != null && variacao >= a.valor
      if (!bate) continue
      const nome = a.metrica === 'evento' ? `eventos "${a.evento}"` : ROTULO[a.metrica]
      const fmt = (n: number) => a.metrica === 'receita' ? n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : Math.round(n).toLocaleString('pt-BR')
      const texto = a.condicao === 'cai' || a.condicao === 'sobe'
        ? `${nome[0].toUpperCase()}${nome.slice(1)} ${variacao! < 0 ? 'caíram' : 'subiram'} ${Math.abs(Math.round(variacao!))}%: ${fmt(atual)} contra a média de ${fmt(media)} nos 7 dias antes.`
        : `${nome[0].toUpperCase()}${nome.slice(1)}: ${fmt(atual)} (${a.condicao === 'abaixo' ? 'abaixo' : 'acima'} de ${fmt(a.valor)}).`
      const r = await db.query(`INSERT INTO analytics.alert_hits (alert_id, workspace_id, property_id, dia, valor, referencia, texto) VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (alert_id, dia) DO NOTHING RETURNING id`, [a.id, a.workspace_id, a.property_id, dia, atual, a.condicao === 'cai' || a.condicao === 'sobe' ? media : a.valor, texto])
      disparos += r.length
    }
    return { alertas: alertas.length, disparos }
  })
}

export function ontemEmBrasilia(agora = new Date()) {
  const br = new Date(agora.getTime() - 3 * 3600000 - 86400000)
  return br.toISOString().slice(0, 10)
}

/** Verificar agora, pela tela: o site precisa ser visível para a pessoa (conferido antes, como ela). */
export async function verificarDoSite(db: Db, propertyId: string, dia?: string) {
  const [p] = await db.query('SELECT id FROM analytics.properties WHERE id = $1', [propertyId])
  if (!p) throw new AnalyticsError('Site não encontrado nesta empresa.', 404)
  return verificarAlertas(dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : undefined, propertyId)
}
