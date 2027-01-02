import { runQuery } from '@/lib/postgres'

import { partyMatch } from './partyMatch'
import { CARD_TRANSFER_TOLERANCE } from './reconciliationLinks'

type Direction = 'credito' | 'debito'
type Line = { id: string; conta: string; tipo: Direction; data: string; descricao: string; contraparte: string | null; valor: number; falta: number; tolerancia_valor: number; tolerancia_dias: number; aproximada: boolean }
type Movement = {
  especie: 'pagamento' | 'adiantamento' | 'transferencia'; id: string; conta: string; tipo: Direction; data: string
  valor: number; falta: number; repasse: boolean; participante: string | null; titulo: string | null
}
type Pair = { line: Line; movement: Movement; value: number; days: number; name: number; cites: string | null }

const cents = (value: number) => Math.round(Number(value) * 100)
const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000)
/** Repasse previsto do cartão: procura até 5 dias antes e depois da data prevista. */
const CARD_DAYS = 5
/** Junta no máximo quatro movimentos, escolhidos entre os doze mais prováveis: mais que isso vira coincidência de soma. */
const COMBINATION_SIZE = 4, COMBINATION_POOL = 12

async function pendingLines(tenantId: number) {
  const rows = await runQuery<Line>(
    `SELECT t.id::text, t.conta_financeira_id::text AS conta, t.tipo, t.data_transacao::text AS data, t.descricao, t.contraparte, t.valor::float8 AS valor,
       (t.valor - coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = t.empresa_id AND i.transacao_bancaria_id = t.id AND i.desfeito_em IS NULL), 0))::float8 AS falta,
       coalesce(regra.tolerancia_valor, 0)::float8 AS tolerancia_valor, coalesce(regra.tolerancia_dias, 5)::int AS tolerancia_dias, coalesce(regra.correspondencia_aproximada, true) AS aproximada
     FROM erp.transacoes_bancarias t
     -- Uma regra só por linha: a da conta vale antes da geral.
     LEFT JOIN LATERAL (SELECT r.tolerancia_valor, r.tolerancia_dias, r.correspondencia_aproximada FROM erp.regras_conciliacao_bancaria r
       WHERE r.empresa_id = t.empresa_id AND (r.conta_financeira_id = t.conta_financeira_id OR r.conta_financeira_id IS NULL) AND r.ativo AND r.excluido_em IS NULL
       ORDER BY r.conta_financeira_id NULLS LAST, r.id DESC LIMIT 1) regra ON true
     WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL`, [tenantId])
  return rows.filter(row => cents(row.falta) > 0)
}

/** O que ainda falta ligar ao extrato. Um movimento ligado em parte aparece pelo que falta. */
function openMovements(tenantId: number, from: string, to: string) {
  const linked = (column: string, id: string, account = '') => `coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i
    ${account ? 'JOIN erp.transacoes_bancarias o ON o.empresa_id = i.empresa_id AND o.id = i.transacao_bancaria_id' : ''}
    WHERE i.empresa_id = $1 AND i.${column} = ${id} AND i.desfeito_em IS NULL${account ? ` AND o.conta_financeira_id = ${account}` : ''}), 0)`
  return runQuery<Movement>(
    `SELECT * FROM (
       SELECT 'pagamento' AS especie, p.id::text, p.conta_financeira_id::text AS conta, CASE WHEN p.tipo = 'receber' THEN 'credito' ELSE 'debito' END AS tipo, p.data_pagamento::text AS data,
         p.valor_liquido::float8 AS valor, (p.valor_liquido - ${linked('pagamento_id', 'p.id')})::float8 AS falta, false AS repasse,
         coalesce(cliente.nome, fornecedor.nome) AS participante, coalesce(cr.descricao, cp.descricao) AS titulo
       FROM erp.pagamentos p
       LEFT JOIN erp.contas_receber_parcelas rp ON rp.empresa_id = p.empresa_id AND rp.id = p.conta_receber_parcela_id
       LEFT JOIN erp.contas_receber cr ON cr.empresa_id = p.empresa_id AND cr.id = rp.conta_receber_id
       LEFT JOIN erp.entidades cliente ON cliente.empresa_id = p.empresa_id AND cliente.id = cr.cliente_id
       LEFT JOIN erp.contas_pagar_parcelas pp ON pp.empresa_id = p.empresa_id AND pp.id = p.conta_pagar_parcela_id
       LEFT JOIN erp.contas_pagar cp ON cp.empresa_id = p.empresa_id AND cp.id = pp.conta_pagar_id
       LEFT JOIN erp.entidades fornecedor ON fornecedor.empresa_id = p.empresa_id AND fornecedor.id = cp.fornecedor_id
       WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL AND NOT p.conciliado AND p.valor_liquido > 0
       UNION ALL
       SELECT 'adiantamento', a.id::text, a.conta_financeira_id::text, CASE WHEN (a.lado = 'receber') = (a.tipo = 'constituicao') THEN 'credito' ELSE 'debito' END, a.data_movimento::text,
         a.valor::float8, (a.valor - ${linked('adiantamento_id', 'a.id')})::float8, false, e.nome, CASE WHEN a.tipo = 'devolucao' THEN 'Devolução de adiantamento' ELSE 'Adiantamento' END
       FROM erp.adiantamentos a JOIN erp.entidades e ON e.empresa_id = a.empresa_id AND e.id = a.entidade_id
       WHERE a.empresa_id = $1 AND a.tipo <> 'reversao' AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)
       UNION ALL
       -- A transferência aparece nos dois extratos: saída na origem e entrada no destino.
       SELECT 'transferencia', f.id::text, ponta.conta::text, ponta.tipo, f.data_transferencia::text, f.valor::float8, (f.valor - ${linked('transferencia_financeira_id', 'f.id', 'ponta.conta')})::float8, false,
         NULL, 'Transferência de ' || origem.nome || ' para ' || destino.nome
       FROM erp.transferencias_financeiras f
       JOIN erp.contas_financeiras origem ON origem.empresa_id = f.empresa_id AND origem.id = f.conta_origem_id
       JOIN erp.contas_financeiras destino ON destino.empresa_id = f.empresa_id AND destino.id = f.conta_destino_id
       CROSS JOIN LATERAL (VALUES (f.conta_origem_id, 'debito'), (f.conta_destino_id, 'credito')) AS ponta(conta, tipo)
       WHERE f.empresa_id = $1 AND f.status = 'concluida' AND f.pagamento_origem_id IS NULL AND f.excluido_em IS NULL
       UNION ALL
       -- Repasses previstos da maquininha (cartão): crédito no banco de destino perto da data e do valor previstos.
       SELECT 'transferencia', f.id::text, f.conta_destino_id::text, 'credito', f.data_transferencia::text, f.valor::float8, f.valor::float8, true, NULL, coalesce(f.descricao, 'Repasse do cartão')
       FROM erp.transferencias_financeiras f WHERE f.empresa_id = $1 AND f.status = 'pendente' AND f.pagamento_origem_id IS NOT NULL AND f.excluido_em IS NULL
     ) m WHERE m.falta > 0 AND m.data::date BETWEEN $2::date - 31 AND $3::date + 31`, [tenantId, from, to])
}

const key = (movement: Movement) => `${movement.especie}:${movement.id}:${movement.tipo}`
const textOf = (line: Line) => `${line.descricao} ${line.contraparte || ''}`

/** Repasses de um dia, ou movimentos que somam exatamente o valor da linha. */
function combination(line: Line, pool: Movement[], names: string[]): { items: Movement[]; safe: boolean } | null {
  const missing = cents(line.falta)
  const transfers = pool.filter(m => m.repasse && daysBetween(m.data, line.data) <= CARD_DAYS)
  if (missing === cents(line.valor)) {
    const days = [...new Set(transfers.map(m => m.data))].map(day => transfers.filter(m => m.data === day)).filter(items => items.length > 1)
      .map(items => ({ items, total: items.reduce((sum, m) => sum + cents(m.valor), 0) }))
      .filter(group => Math.abs(group.total - missing) <= group.total * CARD_TRANSFER_TOLERANCE)
      .sort((a, b) => Math.abs(a.total - missing) - Math.abs(b.total - missing) || daysBetween(a.items[0].data, line.data) - daysBetween(b.items[0].data, line.data))
    if (days[0]) return { items: days[0].items, safe: days.length === 1 && days[0].total === missing }
  }
  const search = (source: Movement[]) => {
    const options = source.filter(m => cents(m.falta) < missing)
      .map(m => ({ m, name: partyMatch(textOf(line), m.participante), days: daysBetween(m.data, line.data) }))
      .sort((a, b) => b.name - a.name || a.days - b.days || Number(a.m.id) - Number(b.m.id)).slice(0, COMBINATION_POOL).map(item => item.m)
    const found: Movement[][] = []
    const walk = (start: number, left: number, items: Movement[]) => {
      if (left === 0) { if (items.length > 1) found.push(items); return }
      if (items.length === COMBINATION_SIZE) return
      for (let i = start; i < options.length; i++) { const value = cents(options[i].falta); if (value <= left) walk(i + 1, left - value, [...items, options[i]]) }
    }
    walk(0, missing, [])
    return found
  }
  const allowed = (m: Movement) => !m.repasse && (line.aproximada ? daysBetween(m.data, line.data) <= line.tolerancia_dias : m.data === line.data)
  const found = [...search(pool.filter(allowed)), ...(missing === cents(line.valor) ? search(transfers) : [])]
  if (!found.length) return null
  // A soma pode dar certo por acaso: vale primeiro o que é de uma pessoa só, e mais ainda se o extrato cita o nome dela.
  const score = (items: Movement[]) => {
    const party = items[0].participante
    const same = Boolean(party) && items.every(m => m.participante === party)
    return (same ? 1 + partyMatch(textOf(line), party) : 0) * 10 - items.length
  }
  found.sort((a, b) => score(b) - score(a))
  const party = found[0][0].participante
  const same = Boolean(party) && found[0].every(m => m.participante === party)
  const other = same ? null : citedParty(line, names, found[0].map(m => m.participante))
  return { items: found[0], safe: (found.length === 1 || score(found[0]) > score(found[1])) && same && partyMatch(textOf(line), party) > 0 && !other }
}

/** Alguém do cadastro citado na linha que não é o participante do lançamento. */
function citedParty(line: Line, names: string[], parties: Array<string | null>) {
  if (parties.some(name => partyMatch(textOf(line), name) > 0)) return null
  return names.find(name => !parties.includes(name) && partyMatch(textOf(line), name) > 10) ?? null
}

/**
 * CB-31: cada linha pendente do extrato com o movimento mais parecido da mesma conta e do mesmo sentido: recebimento,
 * pagamento, adiantamento, transferência ou repasse previsto do cartão. Com valores iguais, o nome citado no extrato
 * desempata antes da data. Um movimento é sugerido para uma linha só. Quem sobra tenta a soma de vários movimentos.
 * A sugestão é segura quando não há outro par igualmente bom e nada no extrato aponta para outra pessoa.
 */
export async function suggestBankReconciliations(tenantId: number) {
  const lines = await pendingLines(tenantId)
  if (!lines.length) return [] as Array<Record<string, unknown>>
  const dates = lines.map(line => line.data).sort()
  const movements = await openMovements(tenantId, dates[0], dates[dates.length - 1])
  const names = [...new Set(movements.map(m => m.participante).filter((name): name is string => Boolean(name)))]
  const groups = new Map<string, Movement[]>()
  for (const movement of movements) { const group = `${movement.conta}|${movement.tipo}`; groups.set(group, [...(groups.get(group) || []), movement]) }
  for (const group of groups.values()) group.sort((a, b) => a.falta - b.falta)

  const pairs: Pair[] = []
  for (const line of lines) {
    const group = groups.get(`${line.conta}|${line.tipo}`) || []
    const tolerance = line.aproximada ? line.tolerancia_valor : 0
    const low = Math.min(line.falta - tolerance, line.falta / (1 + CARD_TRANSFER_TOLERANCE)) - 0.01, high = Math.max(line.falta + tolerance, line.falta / (1 - CARD_TRANSFER_TOLERANCE)) + 0.01
    let start = 0, end = group.length
    while (start < end) { const middle = (start + end) >> 1; if (group[middle].falta < low) start = middle + 1; else end = middle }
    for (let i = start; i < group.length && group[i].falta <= high; i++) {
      const movement = group[i], value = Math.abs(cents(line.falta) - cents(movement.falta)), days = daysBetween(line.data, movement.data)
      if (movement.repasse ? cents(line.falta) !== cents(line.valor) || days > CARD_DAYS || value > cents(movement.valor) * CARD_TRANSFER_TOLERANCE : value > cents(tolerance) || days > line.tolerancia_dias) continue
      // Sem aproximação, só o mesmo valor no mesmo dia.
      if (!line.aproximada && (value || days)) continue
      const name = partyMatch(textOf(line), movement.participante)
      const cites = name ? null : citedParty(line, names, [movement.participante])
      pairs.push({ line, movement, value, days, name: cites ? -1 : name, cites })
    }
  }
  pairs.sort((a, b) => a.value - b.value || b.name - a.name || a.days - b.days || Number(a.movement.repasse) - Number(b.movement.repasse)
    || Number(a.line.id) - Number(b.line.id) || Number(a.movement.id) - Number(b.movement.id))

  const quality = (pair: Pair) => `${pair.value}|${pair.name}|${pair.days}`
  const ties = new Map<string, number>()
  const count = (name: string) => ties.set(name, (ties.get(name) || 0) + 1)
  for (const pair of pairs) { count(`l${pair.line.id}|${quality(pair)}`); count(`m${key(pair.movement)}|${quality(pair)}`); count(`v${pair.line.id}|${pair.value}`) }
  const usedLines = new Set<string>(), usedMovements = new Set<string>()
  const suggestions: Array<Record<string, unknown>> = []
  const base = (line: Line) => ({ transacao_id: line.id, conta_financeira_id: line.conta, data: line.data, descricao: line.descricao, valor: line.valor, valor_pendente: line.falta, sentido: line.tipo })
  for (const pair of pairs) {
    const { line, movement } = pair
    if (usedLines.has(line.id) || usedMovements.has(key(movement))) continue
    usedLines.add(line.id); usedMovements.add(key(movement))
    const unique = ties.get(`l${line.id}|${quality(pair)}`) === 1 && ties.get(`m${key(movement)}|${quality(pair)}`) === 1
    // Outro lançamento de mesmo valor e nenhum nome no extrato: a data mais próxima não prova nada.
    const ambiguous = pair.name <= 0 && (ties.get(`v${line.id}|${pair.value}`) || 0) > 1
    const exact = pair.value === 0
    suggestions.push({
      ...base(line),
      pagamento_id: movement.especie === 'pagamento' ? movement.id : null, adiantamento_id: movement.especie === 'adiantamento' ? movement.id : null, transferencia_id: movement.especie === 'transferencia' ? movement.id : null,
      participante: movement.participante, titulo: movement.titulo, data_pagamento: movement.data, valor_liquido: movement.valor, valor_disponivel: movement.falta,
      diferenca_valor: pair.value / 100, diferenca_dias: pair.days,
      tipo: movement.repasse ? (exact ? 'repasse' : 'repasse_divergente') : exact && pair.days === 0 ? 'exata' : 'aproximada',
      segura: unique && !ambiguous && !pair.cites && (!movement.repasse || exact),
      alerta: pair.cites ? `O extrato cita ${pair.cites}, e este lançamento é de ${movement.participante || 'outra pessoa'}.`
        : ambiguous || !unique ? 'Há outra combinação com o mesmo valor. Confira antes de conciliar.' : null,
    })
  }
  for (const line of lines) {
    if (usedLines.has(line.id)) continue
    const pool = (groups.get(`${line.conta}|${line.tipo}`) || []).filter(movement => !usedMovements.has(key(movement)))
    const found = pool.length > 1 ? combination(line, pool, names) : null
    if (!found) continue
    for (const movement of found.items) usedMovements.add(key(movement))
    const total = found.items.reduce((sum, m) => sum + cents(m.falta), 0), parties = [...new Set(found.items.map(m => m.participante).filter(Boolean))]
    suggestions.push({
      ...base(line), pagamento_id: null, adiantamento_id: null, transferencia_id: null,
      movimentos: found.items.map(m => ({ referencia: m.especie === 'pagamento' ? m.id : `${m.especie}:${m.id}`, tipo: m.especie, data: m.data, valor: m.falta, participante: m.participante, titulo: m.titulo })),
      participante: parties.length === 1 ? parties[0] : null, titulo: `${found.items.length} ${found.items[0].repasse ? 'repasses do cartão' : 'lançamentos'}`, data_pagamento: found.items[0].data,
      valor_liquido: total / 100, valor_disponivel: total / 100, diferenca_valor: Math.abs(total - cents(line.falta)) / 100, diferenca_dias: Math.max(...found.items.map(m => daysBetween(m.data, line.data))),
      tipo: found.items[0].repasse ? 'repasses' : 'combinada', segura: found.safe, alerta: found.safe ? null : 'A soma bate com o extrato. Confira se são mesmo estes lançamentos.',
    })
  }
  return suggestions.sort((a, b) => Number(a.transacao_id) - Number(b.transacao_id))
}
