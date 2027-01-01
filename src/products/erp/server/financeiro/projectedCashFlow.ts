// Fluxo de caixa projetado (até 180 dias): saldo de hoje + parcelas em aberto (receber/pagar, inclusive previsões),
// repasses da maquininha e as próximas ocorrências das recorrências ainda não geradas. Cenários simulam atraso e
// inadimplência dos recebimentos e despesas a mais, e a tela avisa o primeiro dia de saldo negativo.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'
import { cashFlowSql } from '../relatorios/financialReports'
import { financialCompositionSql } from './financialComposition'

type Row = Record<string, unknown>
export const projectionSchema = z.object({
  dias: z.coerce.number().int().refine(value => [30, 60, 90, 120, 180].includes(value), 'Horizonte inválido.').default(90),
  atraso_pct: z.coerce.number().min(0).max(100).default(0),
  atraso_dias: z.coerce.number().int().min(1).max(120).default(30),
  inadimplencia_pct: z.coerce.number().min(0).max(100).default(0),
  despesas_extra_pct: z.coerce.number().min(0).max(200).default(0),
  saldo_minimo: z.coerce.number().min(0).max(1e11).default(0),
}).strict()
export type ProjectionInput = z.infer<typeof projectionSchema>
export type ProjectionItem = { data: string; valor: number; origem: 'receber' | 'pagar' | 'repasse' | 'recorrencia'; descricao: string; atrasado: boolean }

const round = (value: number) => Math.round(value * 100) / 100
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
function step(date: string, frequency: string, interval: number) {
  const [y, m, d] = date.split('-').map(Number)
  if (frequency === 'dia') return addDays(date, interval)
  if (frequency === 'semana') return addDays(date, 7 * interval)
  const months = frequency === 'ano' ? 12 * interval : frequency === 'trimestre' ? 3 * interval : interval
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}

/** Aplica o cenário e acumula dia a dia. Puro, para os testes. */
export function projectBalance(today: string, opening: number, items: ProjectionItem[], input: ProjectionInput) {
  const end = addDays(today, input.dias)
  const moved: ProjectionItem[] = []
  for (const item of items) {
    const date = item.data < today ? today : item.data
    if (item.valor > 0 && item.origem !== 'repasse') {
      const received = item.valor * (1 - input.inadimplencia_pct / 100)
      const late = received * input.atraso_pct / 100
      if (received - late) moved.push({ ...item, data: date, valor: received - late })
      if (late) moved.push({ ...item, data: addDays(date, input.atraso_dias), valor: late, descricao: `${item.descricao} (atraso simulado)` })
    } else moved.push({ ...item, data: date, valor: item.valor < 0 ? item.valor * (1 + input.despesas_extra_pct / 100) : item.valor })
  }
  const days: { data: string; entradas: number; saidas: number; saldo: number }[] = []
  let balance = opening, firstNegative: string | null = null, belowMinimum: string | null = null, lowest = { data: today, saldo: opening }
  for (let date = today; date <= end; date = addDays(date, 1)) {
    const today_ = moved.filter(item => item.data === date)
    const inflow = today_.filter(item => item.valor > 0).reduce((sum, item) => sum + item.valor, 0)
    const outflow = -today_.filter(item => item.valor < 0).reduce((sum, item) => sum + item.valor, 0)
    balance = balance + inflow - outflow
    days.push({ data: date, entradas: round(inflow), saidas: round(outflow), saldo: round(balance) })
    if (balance < 0 && !firstNegative) firstNegative = date
    if (balance < input.saldo_minimo && !belowMinimum) belowMinimum = date
    if (balance < lowest.saldo) lowest = { data: date, saldo: round(balance) }
  }
  const weeks: { inicio: string; entradas: number; saidas: number; saldo_final: number }[] = []
  for (let index = 0; index < days.length; index += 7) {
    const slice = days.slice(index, index + 7)
    weeks.push({ inicio: slice[0].data, entradas: round(slice.reduce((sum, day) => sum + day.entradas, 0)), saidas: round(slice.reduce((sum, day) => sum + day.saidas, 0)), saldo_final: slice[slice.length - 1].saldo })
  }
  return { dias: days, semanas: weeks, primeiro_negativo: firstNegative, abaixo_minimo: belowMinimum, menor_saldo: lowest, saldo_final: round(balance),
    entradas: round(days.reduce((sum, day) => sum + day.entradas, 0)), saidas: round(days.reduce((sum, day) => sum + day.saidas, 0)), movimentos: moved.filter(item => item.data <= end) }
}

export async function projectedCashFlow(company: number, input: ProjectionInput) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  // Mesmas contas, movimentos e saldo inicial do relatório de fluxo de caixa ($2 = $3 = hoje).
  const base = cashFlowSql().split('previstos AS (')[0]
  const [header] = await runQuery<Row>(`${base.replace(/,\s*$/, '')}
    SELECT params.hoje::text AS hoje,
      (SELECT coalesce(sum(c.saldo_inicial), 0) FROM contas c WHERE c.data_saldo_inicial IS NULL OR c.data_saldo_inicial <= params.hoje)
      + (SELECT coalesce(sum(v.valor), 0) FROM validos v WHERE v.data <= params.hoje) AS saldo
    FROM params`, [company, null, null])
  const today = String(header.hoje)
  const end = addDays(today, input.dias)
  const [open, scheduled, transfers, recurrences] = await Promise.all([
    runQuery<Row>(`
      SELECT p.data_vencimento::text AS data, composicao.saldo AS valor, 'receber' AS lado, coalesce(nullif(c.descricao, ''), 'Conta a receber') AS descricao, e.nome AS pessoa
      FROM erp.contas_receber_parcelas p JOIN erp.contas_receber c ON c.empresa_id = p.empresa_id AND c.id = p.conta_receber_id
      LEFT JOIN erp.entidades e ON e.empresa_id = c.empresa_id AND e.id = c.cliente_id
      ${financialCompositionSql('receber', 'p')}
      WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status <> 'cancelado' AND composicao.saldo > 0 AND p.data_vencimento <= $2::date
      UNION ALL
      SELECT p.data_vencimento::text, -composicao.saldo, 'pagar', coalesce(nullif(c.descricao, ''), 'Conta a pagar'), e.nome
      FROM erp.contas_pagar_parcelas p JOIN erp.contas_pagar c ON c.empresa_id = p.empresa_id AND c.id = p.conta_pagar_id
      LEFT JOIN erp.entidades e ON e.empresa_id = c.empresa_id AND e.id = c.fornecedor_id
      ${financialCompositionSql('pagar', 'p')}
      WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND c.excluido_em IS NULL AND p.status <> 'cancelado' AND composicao.saldo > 0 AND p.data_vencimento <= $2::date`, [company, end]),
    // Baixas antigas gravadas com data futura: já saíram do saldo em aberto e ainda não entraram no saldo da conta.
    runQuery<Row>(`SELECT p.data_pagamento::text AS data, CASE WHEN p.tipo = 'receber' THEN p.valor_liquido ELSE -p.valor_liquido END AS valor, p.tipo AS lado
      FROM erp.pagamentos p WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.estornado_em IS NULL AND p.estorno_de_pagamento_id IS NULL
        AND p.valor_liquido <> 0 AND p.data_pagamento > $2::date AND p.data_pagamento <= $3::date`, [company, today, end]),
    runQuery<Row>(`SELECT t.data_transferencia::text AS data, t.valor FROM erp.transferencias_financeiras t
      WHERE t.empresa_id = $1 AND t.status = 'pendente' AND t.excluido_em IS NULL AND t.data_transferencia <= $2::date
        AND t.conta_origem_id IN (SELECT id FROM erp.contas_financeiras WHERE empresa_id = $1 AND tipo = 'maquininha')
        AND t.conta_destino_id NOT IN (SELECT id FROM erp.contas_financeiras WHERE empresa_id = $1 AND tipo = 'maquininha')`, [company, end]),
    // Recorrências ativas: valor e última data das contas já geradas; as próximas ocorrências entram na projeção.
    runQuery<Row>(`SELECT r.id, r.tipo, r.frequencia, r.intervalo, r.termino_em::text AS termino, ultima.valor, ultima.vencimento::text AS vencimento, ultima.descricao
      FROM erp.recorrencias_financeiras r
      JOIN LATERAL (
        SELECT c.valor_total AS valor, c.descricao, (SELECT max(pp.data_vencimento) FROM erp.contas_pagar_parcelas pp WHERE pp.empresa_id = c.empresa_id AND pp.conta_pagar_id = c.id) AS vencimento
        FROM erp.contas_pagar c WHERE c.empresa_id = r.empresa_id AND c.recorrencia_financeira_id = r.id AND c.excluido_em IS NULL
        UNION ALL
        SELECT c.valor_total, c.descricao, (SELECT max(pp.data_vencimento) FROM erp.contas_receber_parcelas pp WHERE pp.empresa_id = c.empresa_id AND pp.conta_receber_id = c.id)
        FROM erp.contas_receber c WHERE c.empresa_id = r.empresa_id AND c.recorrencia_financeira_id = r.id AND c.excluido_em IS NULL
        ORDER BY 3 DESC NULLS LAST LIMIT 1
      ) ultima ON true
      WHERE r.empresa_id = $1 AND r.ativa AND r.excluido_em IS NULL AND r.pausada_em IS NULL AND r.encerrada_em IS NULL`, [company]),
  ])
  const items: ProjectionItem[] = [
    ...open.map(row => ({ data: String(row.data), valor: Number(row.valor), origem: row.lado as 'receber' | 'pagar', descricao: `${row.descricao}${row.pessoa ? ` · ${row.pessoa}` : ''}`, atrasado: String(row.data) < today })),
    ...scheduled.map(row => ({ data: String(row.data), valor: Number(row.valor), origem: row.lado as 'receber' | 'pagar', descricao: 'Baixa registrada com data futura', atrasado: false })),
    ...transfers.map(row => ({ data: String(row.data), valor: Number(row.valor), origem: 'repasse' as const, descricao: 'Repasse da maquininha', atrasado: false })),
  ]
  for (const row of recurrences) {
    if (!row.vencimento || !(Number(row.valor) > 0)) continue
    const sign = row.tipo === 'receber' ? 1 : -1
    let date = step(String(row.vencimento), String(row.frequencia), Number(row.intervalo || 1))
    for (let guard = 0; date <= end && guard < 400; guard++, date = step(date, String(row.frequencia), Number(row.intervalo || 1))) {
      if (row.termino && date > String(row.termino)) break
      if (date >= today) items.push({ data: date, valor: sign * Number(row.valor), origem: 'recorrencia', descricao: `${row.descricao ?? 'Recorrência'} (prevista)`, atrasado: false })
    }
  }
  const result = projectBalance(today, Number(header.saldo), items, input)
  return { hoje: today, ate: end, saldo_atual: round(Number(header.saldo)), cenario: input, vencidos: { receber: round(items.filter(item => item.atrasado && item.valor > 0).reduce((sum, item) => sum + item.valor, 0)),
    pagar: round(-items.filter(item => item.atrasado && item.valor < 0).reduce((sum, item) => sum + item.valor, 0)) }, ...result,
    movimentos: result.movimentos.sort((a, b) => a.data.localeCompare(b.data) || a.valor - b.valor).slice(0, 500) }
}
