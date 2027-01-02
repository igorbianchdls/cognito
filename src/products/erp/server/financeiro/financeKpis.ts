import { ERP_TODAY_SQL } from '../core/businessDate'
import { FINANCE_KPIS, financeKpi, type FinanceKpi } from '@/products/erp/shared/financeKpis'

/**
 * Cartões das listas (valor e quantidade). Cada lista define, para cada cartão, a condição das linhas e o valor somado.
 * Os cartões seguem a busca e os filtros de cima, mas não o cartão escolhido nem a situação: escolher um cartão filtra a
 * tabela sem mudar os números. A condição do cartão é a mesma usada no filtro, então a quantidade do cartão é sempre o
 * total de linhas que ele mostra.
 */
export type KpiDefinition<K extends string> = { condicao: Record<K, string>; valor: Record<K, string> }

export function kpiClause<K extends string>(def: KpiDefinition<K>, kpi: K | null, allId: K) {
  return kpi && kpi !== allId ? ` AND (${def.condicao[kpi]})` : ''
}

export function kpiAggregates<K extends string>(def: KpiDefinition<K>, ids: readonly K[]) {
  return ids.map((kpi) =>
    `count(*) FILTER (WHERE ${def.condicao[kpi]})::int AS __kpi_${kpi}_qtd, coalesce(sum(${def.valor[kpi]}) FILTER (WHERE ${def.condicao[kpi]}), 0) AS __kpi_${kpi}_valor`,
  ).join(',\n       ')
}

/** Copia as colunas dos cartões de uma linha da consulta para o registro. */
export function kpiColumns(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(row)) if (key.startsWith('__kpi_')) out[key] = Number(row[key] ?? 0)
  return out
}

/** Lê e remove as colunas dos cartões de um registro: { [cartão]: { valor, quantidade } }, ou null se a lista não tem cartões. */
export function takeKpis(record: Record<string, unknown>): Record<string, { valor: number; quantidade: number }> | null {
  const values: Record<string, { valor: number; quantidade: number }> = {}
  for (const key of Object.keys(record)) {
    const match = /^__kpi_(.+)_(qtd|valor)$/.exec(key)
    if (!match) continue
    const entry = values[match[1]] ??= { valor: 0, quantidade: 0 }
    if (match[2] === 'qtd') entry.quantidade = Number(record[key] ?? 0)
    else entry.valor = Number(record[key] ?? 0)
    delete record[key]
  }
  return Object.keys(values).length ? values : null
}

// Contas a receber e a pagar: Vencidos, Vencem hoje, A vencer, Recebidos/Pagos, Previsões e Total.
// CR-71: previsão não soma em nenhum cartão além do próprio; o Total mostra todas as linhas, mas soma só as efetivas.
const ABERTA = `status NOT IN ('pago', 'cancelado', 'renegociado')`
const EFETIVA = `tipo_lancamento IS DISTINCT FROM 'previsao'`
const FINANCE: KpiDefinition<FinanceKpi> = {
  condicao: {
    vencidos: `status = 'vencido' AND ${EFETIVA}`,
    hoje: `data_vencimento = ${ERP_TODAY_SQL} AND ${ABERTA} AND ${EFETIVA}`,
    a_vencer: `data_vencimento > ${ERP_TODAY_SQL} AND ${ABERTA} AND ${EFETIVA}`,
    quitados: `valor_pago > 0`,
    previsoes: `tipo_lancamento = 'previsao' AND ${ABERTA}`,
    todos: 'true',
  },
  valor: {
    vencidos: 'saldo', hoje: 'saldo', a_vencer: 'saldo', quitados: 'valor_pago', previsoes: 'saldo',
    todos: `CASE WHEN status NOT IN ('cancelado', 'renegociado') AND ${EFETIVA} THEN valor ELSE 0 END`,
  },
}

/** Totais das linhas filtradas (`summary` da lista), com o mesmo critério dos cartões. */
export const financeSummaryColumns = () => ([['overdue', 'vencidos'], ['due_today', 'hoje'], ['upcoming', 'a_vencer'], ['paid', 'quitados'], ['forecast', 'previsoes'], ['total', 'todos']] as Array<[string, FinanceKpi]>)
  .map(([nome, kpi]) => `coalesce(sum(${FINANCE.valor[kpi]}) FILTER (WHERE ${FINANCE.condicao[kpi]}) OVER (), 0) AS __summary_${nome}`).join(',\n       ')

export const financeKpiClause = (filters?: Record<string, string>) => kpiClause(FINANCE, financeKpi(filters?.kpi), 'todos')
export const financeKpiAggregates = () => kpiAggregates(FINANCE, FINANCE_KPIS)
