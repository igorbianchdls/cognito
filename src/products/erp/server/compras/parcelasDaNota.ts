import { MAXIMO_PARCELAS } from '../../regras/geral'

const reais = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * CP-56: as parcelas da compra são as duplicatas da nota. Sem duplicatas, uma parcela na emissão. Quando elas não servem
 * (falta data ou valor, ou a soma não fecha com a nota), uma parcela só, no primeiro vencimento, com aviso: o ERP não inventa valores.
 */
export function parcelasDaNota(nota: { duplicatas: Array<{ vencimento: string; valor: number }>; total: number; emissao: string }) {
  const { duplicatas, emissao } = nota
  const total = Math.round(nota.total * 100), valores = duplicatas.map(item => Math.round(item.valor * 100)), soma = valores.reduce((acc, valor) => acc + valor, 0)
  const unica = { vencimento: duplicatas[0]?.vencimento || emissao, valor: total / 100 }
  if (duplicatas.length === 0) return { parcelas: [unica], aviso: null }
  const sobra = total - soma // centavos de arredondamento do emissor vão na última
  const incompleta = duplicatas.length > MAXIMO_PARCELAS || duplicatas.some(item => !item.vencimento) || valores.some(valor => valor <= 0)
  if (incompleta || Math.abs(sobra) > 5 || valores[valores.length - 1] + sobra <= 0) {
    if (duplicatas.length === 1 && !duplicatas[0].valor) return { parcelas: [unica], aviso: null }
    return { parcelas: [unica], aviso: incompleta
      ? 'As parcelas da nota estão incompletas: a conta a pagar entrou em uma parcela só. Confira os vencimentos.'
      : `As parcelas da nota somam ${reais(soma)}, e a nota vale ${reais(total)}: a conta a pagar entrou em uma parcela só. Confira os vencimentos.` }
  }
  return { parcelas: duplicatas.map((item, index) => ({ vencimento: item.vencimento, valor: (valores[index] + (index === valores.length - 1 ? sobra : 0)) / 100 })), aviso: null }
}
