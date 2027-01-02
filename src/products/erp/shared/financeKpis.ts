/** Cartões de contas a receber e a pagar: a mesma lista no servidor (filtro e totais) e na tela. */
export const FINANCE_KPIS = ['vencidos', 'hoje', 'a_vencer', 'quitados', 'previsoes', 'todos'] as const
export type FinanceKpi = (typeof FINANCE_KPIS)[number]
export type FinanceKpiValues = Record<FinanceKpi, { valor: number; quantidade: number }>

export function financeKpi(value: unknown): FinanceKpi | null {
  return typeof value === 'string' && (FINANCE_KPIS as readonly string[]).includes(value) ? value as FinanceKpi : null
}

export function financeKpiLabel(kpi: FinanceKpi, side: 'receber' | 'pagar') {
  return { vencidos: 'Vencidos', hoje: 'Vencem hoje', a_vencer: 'A vencer', quitados: side === 'receber' ? 'Recebidos' : 'Pagos', previsoes: 'Previsões', todos: 'Total do período' }[kpi]
}

const TONE: Partial<Record<FinanceKpi, 'danger' | 'warning' | 'success' | 'info'>> = { vencidos: 'danger', hoje: 'warning', a_vencer: 'info', quitados: 'success', previsoes: 'info', todos: 'info' }

export function financeKpiCards(values: FinanceKpiValues | null, side: 'receber' | 'pagar') {
  return FINANCE_KPIS.map(id => ({
    id, label: financeKpiLabel(id, side), tone: TONE[id],
    amount: values?.[id].valor ?? 0, count: values?.[id].quantidade ?? 0,
  }))
}

/** Situação mostrada na lista: a previsão em aberto aparece como "Previsão", nunca como vencida. */
export function financeDisplayStatus(record: { status: string; tipo_lancamento?: string }) {
  return record.tipo_lancamento === 'previsao' && !['pago', 'cancelado', 'renegociado'].includes(record.status) ? 'previsao' : record.status
}
