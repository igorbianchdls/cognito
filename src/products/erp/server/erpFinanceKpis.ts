import { ERP_TODAY_SQL } from './erpBusinessDate'
import { FINANCE_KPIS, financeKpi, type FinanceKpi, type FinanceKpiValues } from '@/products/erp/shared/financeKpis'

/**
 * Cartões de contas a receber e a pagar (Vencidos, Vencem hoje, A vencer, Recebidos/Pagos, Total), com valor e quantidade.
 * Seguem a busca e os filtros de cima (período, tipo, origem), mas não o cartão escolhido nem a situação: escolher
 * um cartão filtra a tabela sem mudar os números dos outros. A condição de cada cartão é a mesma usada no filtro,
 * então a quantidade do cartão é sempre o total de linhas que ele mostra.
 */
const ABERTA = `status NOT IN ('pago', 'cancelado', 'renegociado')`
const CONDICAO: Record<FinanceKpi, string> = {
  vencidos: `status = 'vencido'`,
  hoje: `data_vencimento = ${ERP_TODAY_SQL} AND ${ABERTA}`,
  a_vencer: `data_vencimento > ${ERP_TODAY_SQL} AND ${ABERTA}`,
  quitados: `valor_pago > 0`,
  todos: 'true',
}
const VALOR: Record<FinanceKpi, string> = {
  vencidos: 'saldo', hoje: 'saldo', a_vencer: 'saldo', quitados: 'valor_pago',
  todos: `CASE WHEN status NOT IN ('cancelado', 'renegociado') THEN valor ELSE 0 END`,
}

/** Filtro do cartão escolhido (`filter.kpi`), para o WHERE das linhas. */
export function financeKpiClause(filters?: Record<string, string>) {
  const kpi = financeKpi(filters?.kpi)
  return kpi && kpi !== 'todos' ? ` AND (${CONDICAO[kpi]})` : ''
}

/** Colunas agregadas dos cartões, para um SELECT sobre as linhas antes do filtro do cartão e da situação. */
export function financeKpiAggregates() {
  return FINANCE_KPIS.map((kpi) =>
    `count(*) FILTER (WHERE ${CONDICAO[kpi]})::int AS __kpi_${kpi}_qtd, coalesce(sum(${VALOR[kpi]}) FILTER (WHERE ${CONDICAO[kpi]}), 0) AS __kpi_${kpi}_valor`,
  ).join(',\n       ')
}

/** Lê e remove as colunas dos cartões de uma linha da consulta. */
export function takeFinanceKpis(record: Record<string, unknown>): FinanceKpiValues | null {
  if (!(`__kpi_todos_qtd` in record)) return null
  const values = {} as FinanceKpiValues
  for (const kpi of FINANCE_KPIS) {
    values[kpi] = { valor: Number(record[`__kpi_${kpi}_valor`] ?? 0), quantidade: Number(record[`__kpi_${kpi}_qtd`] ?? 0) }
    delete record[`__kpi_${kpi}_valor`]
    delete record[`__kpi_${kpi}_qtd`]
  }
  return values
}

export function financeKpiColumns(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(row)) if (key.startsWith('__kpi_')) out[key] = Number(row[key] ?? 0)
  return out
}
