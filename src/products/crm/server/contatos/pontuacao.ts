// Pontuação dos contatos: cada regra é um filtro dos segmentos com pontos (ex.: "comprou" +50, "sem mensagem há 30 dias"
// -20). A pontuação é a soma das regras que o contato cumpre, recalculada pelo relógio (no máximo de hora em hora por
// empresa) ou na hora, pela tela ou pela API.
import { parseRules } from '../../shared/segments'
import { compileSegment } from './segments'
import type { Query } from '../core/db'

export async function recalcularPontuacao(q: Query, ws: string) {
  const regras = await q<{ rules: unknown; points: number }>('SELECT rules, points FROM crm.score_rules WHERE workspace_id = $1', [ws])
  const partes: string[] = [], params: unknown[] = [ws]
  for (const r of regras) {
    let rules; try { rules = parseRules(r.rules) } catch { continue }
    if (!rules.condicoes.length) continue
    params.push(r.points)
    const pontos = `$${params.length}`
    partes.push(`CASE WHEN ${compileSegment(rules, params)} THEN ${pontos}::int ELSE 0 END`)
  }
  const soma = partes.length ? partes.join(' + ') : '0'
  const mudou = await q<{ n: number }>(`WITH s AS (SELECT c.id, (${soma}) AS pontos FROM crm.contacts c WHERE c.workspace_id = $1)
    UPDATE crm.contacts c SET score = s.pontos FROM s WHERE c.id = s.id AND c.score IS DISTINCT FROM s.pontos RETURNING 1 AS n`, params)
  await q(`INSERT INTO crm.settings (workspace_id, scored_at) VALUES ($1, now()) ON CONFLICT (workspace_id) DO UPDATE SET scored_at = now()`, [ws])
  return { regras: partes.length, contatos_alterados: mudou.length }
}

/** Parte do relógio: empresas com regras e sem cálculo na última hora. */
export async function pontuarPendentes(service: Query, limite = 5) {
  const ws = await service<{ workspace_id: string }>(`SELECT DISTINCT r.workspace_id FROM crm.score_rules r LEFT JOIN crm.settings s ON s.workspace_id = r.workspace_id
    WHERE s.scored_at IS NULL OR s.scored_at < now() - interval '1 hour' LIMIT $1`, [limite])
  for (const w of ws) await recalcularPontuacao(service, w.workspace_id)
  return { empresas: ws.length }
}
