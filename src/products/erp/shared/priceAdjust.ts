// Ajuste automático da tabela de preços: preço do cadastro somado ou subtraído de um valor em R$ ou de um
// percentual, com arredondamento opcional. Usado na venda (servidor) e na prévia da tela.

export type PriceAdjustRule = {
  ajuste_operacao: 'somar' | 'subtrair'
  ajuste_tipo: 'valor' | 'percentual'
  ajuste_valor: number
  arredondamento: 'nenhum' | 'inteiro' | 'final_90' | 'final_99'
}

export const ROUNDING_OPTIONS: Array<[PriceAdjustRule['arredondamento'], string]> = [
  ['nenhum', 'Não arredondar'], ['inteiro', 'Para real inteiro'], ['final_90', 'Terminar em ,90'], ['final_99', 'Terminar em ,99'],
]

const cents = (value: number) => Math.round(value * 100) / 100

/** Preço da tabela para um preço de cadastro; nunca negativo. */
export function adjustedPrice(base: number, rule: PriceAdjustRule) {
  const amount = rule.ajuste_tipo === 'percentual' ? base * Number(rule.ajuste_valor) / 100 : Number(rule.ajuste_valor)
  const raw = Math.max(0, base + (rule.ajuste_operacao === 'somar' ? amount : -amount))
  if (rule.arredondamento === 'inteiro') return Math.round(raw)
  if (rule.arredondamento === 'final_90' || rule.arredondamento === 'final_99') {
    // Final mais próximo (10,95 → 10,90; 10,40 → 9,90 ou 10,90, o mais perto), sem ficar negativo.
    const ending = rule.arredondamento === 'final_90' ? 0.9 : 0.99
    return raw < ending ? cents(raw) : cents(Math.round(raw - ending) + ending)
  }
  return cents(raw)
}

/** Texto da regra para a lista ("Automático: −10%", "Manual"). */
export function adjustLabel(table: Partial<PriceAdjustRule> & { metodo_ajuste?: string }) {
  if (table.metodo_ajuste !== 'automatico') return 'Manual'
  const value = Number(table.ajuste_valor || 0)
  const amount = table.ajuste_tipo === 'percentual' ? `${value.toLocaleString('pt-BR')}%` : value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  return `Automático: ${table.ajuste_operacao === 'somar' ? '+' : '−'}${amount}`
}
