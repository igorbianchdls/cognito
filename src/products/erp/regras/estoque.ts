// Regras de estoque (catálogo: estoque.md). Funções puras.
import { ok, recusa, type Resultado } from './resultado'

/** ES-04: movimentos, contagens e transferências de estoque usam sempre o dia atual da empresa (GE-01). */
export function validarDataMovimento(dados: { data: string | null | undefined; hoje: string; operacao?: 'movimento' | 'contagem' | 'transferencia' }): Resultado {
  if (dados.data === dados.hoje) return ok()
  const mensagem = dados.operacao === 'contagem' ? 'A contagem deve ser registrada no dia atual.'
    : dados.operacao === 'transferencia' ? 'A transferência deve ser registrada no dia atual.'
      : 'Movimentos de estoque devem usar o dia atual. A data histórica do documento permanece no documento de origem.'
  return recusa('ES-04', mensagem, { codigo: 'STOCK_DATE_INVALID' })
}

/** ES-03: uma saída não deixa o físico abaixo do reservado (o disponível nunca fica negativo), salvo produto que permite estoque negativo. */
export function validarSaidaEstoque(dados: { produto: string; fisicoAtual: number; fisicoDepois: number; reservado: number; permiteNegativo?: boolean }): Resultado {
  if (dados.permiteNegativo || dados.fisicoDepois >= dados.reservado) return ok()
  const disponivel = Number((dados.fisicoAtual - dados.reservado).toFixed(4))
  return recusa('ES-03', `Saldo insuficiente para ${dados.produto}. Disponível para saída: ${disponivel}. Saldo físico: ${dados.fisicoAtual}; reservado: ${dados.reservado}.`, { codigo: 'STOCK_OPERATION_INVALID' })
}

/** ES-10: confirmar venda só reserva o disponível (físico − reservado), salvo produto que permite estoque negativo. */
export function validarReservaEstoque(dados: { produto: string; disponivel: number; quantidade: number; permiteNegativo?: boolean }): Resultado {
  return dados.permiteNegativo || dados.disponivel >= dados.quantidade ? ok()
    : recusa('ES-10', `Estoque disponível insuficiente para ${dados.produto}. Disponível: ${dados.disponivel}.`, { codigo: 'STOCK_OPERATION_INVALID' })
}

/**
 * ES-06: custo médio depois de um movimento (custo médio ponderado móvel).
 * - Saída: o custo médio não muda (a saída sai pelo custo médio atual).
 * - Entrada (ou estorno de entrada) com saldo positivo: média ponderada do que havia com o que entrou.
 * - Entrada sobre saldo zerado ou negativo: as unidades vendidas antes da entrada já saíram pelo custo da época;
 *   o que sobra no estoque é só o que acabou de entrar, então o custo médio passa a ser o custo da entrada.
 *   (A média ponderada sobre quantidade negativa distorcia o custo: −10 a R$ 5 + 15 a R$ 8 dava R$ 14.)
 * - Saldo final zero: custo médio zero. Saldo que continua negativo depois da entrada: mantém o custo atual.
 */
export function custoMedioApos(dados: { quantidadeAtual: number; custoMedioAtual: number; quantidadeMovimento: number; custoEntrada: number; estornoEntrada?: boolean }): number {
  const { quantidadeAtual, custoMedioAtual, quantidadeMovimento, custoEntrada } = dados
  const quantidadeDepois = Number((quantidadeAtual + quantidadeMovimento).toFixed(4))
  if (quantidadeDepois === 0) return 0
  const somaValor = (quantidadeMovimento > 0 || dados.estornoEntrada) && quantidadeDepois > 0
  if (!somaValor) return custoMedioAtual
  if (quantidadeMovimento > 0 && !dados.estornoEntrada && quantidadeAtual <= 0) return Number(custoEntrada.toFixed(6))
  return Number((((quantidadeAtual * custoMedioAtual) + (quantidadeMovimento * custoEntrada)) / quantidadeDepois).toFixed(6))
}
