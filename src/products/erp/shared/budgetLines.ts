/**
 * Linhas do orçamento anual que não têm categoria financeira (CO-33): são as que a DRE por competência calcula sozinha.
 * `grupo` é o grupo da DRE e `sinal` diz se o valor positivo soma ou subtrai do resultado.
 */
export const BUDGET_LINES = {
  devolucoes: { nome: 'Devoluções de vendas', grupo: 2, sinal: -1 },
  cmv: { nome: 'CMV (custo das mercadorias vendidas)', grupo: 3, sinal: -1 },
  encargos_receber: { nome: 'Juros, multas e descontos em recebimentos', grupo: 7, sinal: 1 },
  encargos_pagar: { nome: 'Juros, multas e descontos em pagamentos', grupo: 7, sinal: -1 },
} as const
export type BudgetLineId = keyof typeof BUDGET_LINES
export const BUDGET_LINE_IDS = Object.keys(BUDGET_LINES) as [BudgetLineId, ...BudgetLineId[]]
