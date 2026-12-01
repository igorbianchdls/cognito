// Faixas usadas em "Mais filtros": valor, data de cadastro e recorrência. As opções são as mesmas na tela e no servidor.

export const VALUE_RANGES = [
  ['ate_100', 'Até R$ 100', null, 100],
  ['100_1000', 'De R$ 100 a R$ 1.000', 100, 1000],
  ['1000_10000', 'De R$ 1.000 a R$ 10.000', 1000, 10000],
  ['acima_10000', 'Acima de R$ 10.000', 10000, null],
] as const

export const CREATED_RANGES = [
  ['hoje', 'Hoje', 0],
  ['7d', 'Últimos 7 dias', 7],
  ['30d', 'Últimos 30 dias', 30],
  ['90d', 'Últimos 90 dias', 90],
  ['365d', 'Últimos 12 meses', 365],
] as const

export const RECURRENCE_OPTIONS = [['unica', 'Única'], ['recorrente', 'Recorrente']] as const

export const valueRangeOptions = (): [string, string][] => VALUE_RANGES.map(([id, label]) => [id, label])
export const createdRangeOptions = (): [string, string][] => CREATED_RANGES.map(([id, label]) => [id, label])
export const recurrenceOptions = (): [string, string][] => RECURRENCE_OPTIONS.map(([id, label]) => [id, label])

const list = (value: unknown) => String(value ?? '').split(',').filter(Boolean)

/** Faixas de valor escolhidas (várias somam com OU). */
export function valueRangeClause(column: string, value: unknown, push: (v: unknown) => string) {
  const parts = VALUE_RANGES.filter(([id]) => list(value).includes(id)).map(([, , min, max]) =>
    [min != null ? `${column} >= ${push(min)}` : '', max != null ? `${column} < ${push(max)}` : ''].filter(Boolean).join(' AND '))
  return parts.length ? ` AND ((${parts.join(') OR (')}))` : ''
}

/** Cadastro a partir do início do dia (Brasília) N dias atrás; com várias faixas vale a mais larga. */
export function createdRangeClause(column: string, value: unknown) {
  const days = CREATED_RANGES.filter(([id]) => list(value).includes(id)).map(([, , d]) => d as number)
  if (!days.length) return ''
  const widest = Math.max(...days)
  return ` AND ${column} >= (((now() AT TIME ZONE 'America/Sao_Paulo')::date - ${widest})::timestamp AT TIME ZONE 'America/Sao_Paulo')`
}

/** Única x recorrente; as duas juntas não filtram. */
export function recurrenceClause(column: string, value: unknown) {
  const chosen = list(value)
  if (chosen.length !== 1) return ''
  return chosen[0] === 'recorrente' ? ` AND ${column} IS NOT NULL` : chosen[0] === 'unica' ? ` AND ${column} IS NULL` : ''
}
