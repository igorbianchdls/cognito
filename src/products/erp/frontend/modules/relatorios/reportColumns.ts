import { formatErpValue } from '@/products/erp/frontend/services/erpProfessionalClient'

// Nomes das colunas dos relatórios na tela e na planilha exportada; a API continua com os nomes técnicos.
const LABELS: Record<string, string> = {
  competencia: 'Competência', entradas_realizadas: 'Entradas realizadas', saidas_realizadas: 'Saídas realizadas', entradas_previstas: 'Entradas previstas',
  saidas_previstas: 'Saídas previstas', saldo_inicial_contas: 'Saldo inicial das contas', saldo_mes: 'Saldo do mês', saldo_acumulado: 'Saldo acumulado',
  a_vencer: 'A vencer', vencido_1_30: 'Vencido de 1 a 30 dias', vencido_31_60: 'Vencido de 31 a 60 dias', vencido_61_90: 'Vencido de 61 a 90 dias',
  vencido_mais_90: 'Vencido há mais de 90 dias', vencido: 'Total vencido', total: 'Total', parcelas: 'Parcelas', status: 'Situação', tipo: 'Tipo',
  comissao: 'Comissão', a_pagar: 'A pagar', receita_liquida: 'Receita líquida', margem_percentual: 'Margem (%)', custo_estimado: 'Custo estimado', sem_custo: 'Sem custo',
  item: 'Produto ou serviço', sku: 'SKU', quantidade_fisica: 'Quantidade em estoque', custo_medio: 'Custo médio', valor_estoque: 'Valor em estoque',
}

export function reportColumnLabel(column: string) {
  const text = column.replaceAll('_', ' ')
  return LABELS[column] ?? text.charAt(0).toUpperCase() + text.slice(1)
}

const VALUES: Record<string, string> = { produto: 'Produto', servico: 'Serviço', receita: 'Receita', despesa: 'Despesa', receber: 'A receber', pagar: 'A pagar' }

const DECIMALS = new Set(['margem_percentual', 'quantidade', 'quantidade_fisica'])

export function reportValue(column: string, value: unknown) {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  // O banco manda decimais como texto ("38.0"); na tela, com vírgula.
  if (DECIMALS.has(column) && value != null && value !== '') return formatErpValue(Number(value))
  if (column === 'tipo') return VALUES[String(value)] ?? formatErpValue(value)
  return formatErpValue(value)
}
