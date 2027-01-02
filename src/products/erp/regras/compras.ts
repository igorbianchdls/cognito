// Regras de compras (catálogo: compras.md). Funções puras.
import { ok, recusa, type Resultado } from './resultado'

/** CP-10: confirmar exige compra não cancelada, com fornecedor, total > 0, pelo menos um item e data válida. */
export function validarConfirmacaoCompra(dados: { cancelada?: boolean; temFornecedor?: boolean; total?: number; quantidadeItens?: number; dataValida?: boolean }): Resultado {
  if (dados.cancelada) return recusa('CP-10', 'Compra cancelada não pode ser confirmada.')
  if (dados.temFornecedor === false) return recusa('CP-10', 'Compra precisa ter fornecedor para ser confirmada.')
  if (dados.total !== undefined && !(Math.round(dados.total * 100) > 0)) return recusa('CP-10', 'Compra precisa ter total maior que zero para ser confirmada.')
  if (dados.quantidadeItens !== undefined && dados.quantidadeItens <= 0) return recusa('CP-10', 'Compra precisa ter pelo menos um item para ser confirmada.')
  if (dados.dataValida === false) return recusa('CP-10', 'Compra precisa ter data valida para ser confirmada.')
  return ok()
}

/**
 * CP-31: não cancela compra que já teve mercadoria recebida (o caminho é a devolução ao fornecedor, CP-40), nem com nota
 * fiscal vinculada ativa ou com pagamento (estorne antes).
 */
export function validarCancelamentoCompra(fatos: { temRecebimento?: boolean; temNotaAtiva?: boolean; temPagamento?: boolean }): Resultado {
  if (fatos.temRecebimento) return recusa('CP-31', 'Esta compra já teve mercadoria recebida. Use a devolução ao fornecedor em vez de cancelar.', { codigo: 'PURCHASE_HAS_RECEIPTS', status: 409 })
  if (fatos.temNotaAtiva) return recusa('CP-31', 'Desvincule ou cancele a nota fiscal antes de cancelar a compra.')
  if (fatos.temPagamento) return recusa('CP-31', 'Compra com pagamento não pode ser cancelada sem estorno.')
  return ok()
}

/**
 * CP-32: cancelar o que falta vale para compra recebida em parte. O que chegou fica no estoque e na conta a pagar; o resto sai.
 */
export function validarCancelamentoRestanteCompra(fatos: { situacao?: string; temNotaAtiva?: boolean; semSaldoCentavos?: number }): Resultado {
  if (fatos.situacao !== undefined && fatos.situacao !== 'parcialmente_recebida')
    return recusa('CP-32', fatos.situacao === 'confirmada' ? 'Nada foi recebido ainda. Cancele a compra inteira.' : 'Só dá para cancelar o que falta de uma compra recebida em parte.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.temNotaAtiva) return recusa('CP-32', 'A nota fiscal ligada a esta compra inclui o que não chegou. Desvincule ou cancele a nota antes.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.semSaldoCentavos) return recusa('CP-32', semSaldoCompra(fatos.semSaldoCentavos), { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}
const semSaldoCompra = (centavos: number) => `Esta compra já foi paga além do que ficaria a pagar: R$ ${(centavos / 100).toFixed(2).replace('.', ',')} a mais. Estorne o pagamento antes.`

/**
 * CP-40, CP-41, CP-43: devolve-se ao fornecedor o que já chegou, no todo ou em parte, nunca mais que o recebido. Exige
 * compra de produtos e reverter créditos e renegociações antes. Compra inteira devolvida não se devolve de novo.
 */
export function validarDevolucaoCompra(fatos: { jaDevolvida?: boolean; situacao?: string; tipoCompra?: string; temCreditosOuRenegociacoes?: boolean; semSaldoCentavos?: number }): Resultado {
  if (fatos.jaDevolvida) return recusa('CP-41', 'Esta compra já foi devolvida integralmente.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.situacao !== undefined && (!['recebida', 'parcialmente_recebida'].includes(fatos.situacao) || fatos.tipoCompra !== 'produto')) {
    return recusa('CP-40', 'A devolução exige uma compra de produtos com mercadoria recebida.', { codigo: 'INVALID_STATE', status: 409 })
  }
  if (fatos.temCreditosOuRenegociacoes) return recusa('CP-43', 'Reverta créditos e renegociações vinculados antes de devolver a compra.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.semSaldoCentavos) return recusa('CP-43', semSaldoCompra(fatos.semSaldoCentavos), { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}

/** CP-40: de cada item, devolve no máximo o que chegou e ainda não voltou. */
export function validarQuantidadeDevolucaoCompra(dados: { item: string; quantidade: number; recebida: number }): Resultado {
  return dados.quantidade <= dados.recebida + 1e-9 ? ok()
    : recusa('CP-40', `Só ${dados.recebida} unidade(s) de ${dados.item} chegaram e ainda podem ser devolvidas.`, { codigo: 'INVALID_STATE', status: 409 })
}

/**
 * CP-57: devolução (finNFe 4) e entrada registrada pelo próprio emitente (tpNF 0) não são compra: não geram estoque nem
 * conta a pagar.
 */
export function validarNotaDeCompra(nota: { tipo_operacao: string; finalidade: string }): Resultado {
  const motivo = nota.finalidade === 'devolucao' ? 'Esta é uma nota de devolução' : nota.tipo_operacao === 'entrada' ? 'Esta é uma nota de entrada do próprio emitente' : null
  return motivo ? recusa('CP-57', `${motivo}, não uma compra. Ela não gera estoque nem conta a pagar. Para só guardar a nota, desligue "Gerar ou vincular compra" na importação do XML.`) : ok()
}

/**
 * CP-13: só compra efetiva gera conta a pagar; cotação e pedido precisam ser confirmados antes. (Antes no banco, BD-42.)
 * CP-14: o pedido gera só a previsão, que vira conta a pagar na confirmação.
 */
export function validarContaPagarDaCompra(dados: { tipoMovimento: string; previsao?: boolean }): Resultado {
  return dados.tipoMovimento === 'compra' || (dados.previsao && ehPedidoDeCompra(dados.tipoMovimento)) ? ok()
    : recusa('CP-13', 'Só compra confirmada gera conta a pagar. Confirme a cotação ou o pedido antes.', { codigo: 'INVALID_STATE', status: 409 })
}

export const ehPedidoDeCompra = (tipoMovimento: unknown) => tipoMovimento === 'pedido_compra' || tipoMovimento === 'pedido_recorrente'

/** CP-07: cotação em rascunho e pedido ainda sem recebimento podem ser editados. */
export function validarEdicaoCompra(dados: { situacao: string; tipoMovimento: string; temRecebimento: boolean }): Resultado {
  if (dados.situacao === 'rascunho' && dados.tipoMovimento === 'cotacao') return ok()
  if (ehPedidoDeCompra(dados.tipoMovimento) && dados.situacao === 'confirmada' && !dados.temRecebimento) return ok()
  return recusa('CP-07', 'Só dá para editar cotação e pedido de compra que ainda não foram confirmados nem recebidos.', { codigo: 'INVALID_STATE', status: 409 })
}

/** CP-15: compra nova só com fornecedor, produtos e serviços ativos. */
export function validarCadastroAtivo(dados: { tipo: 'fornecedor' | 'produto' | 'serviço'; nome: string; ativo: boolean }): Resultado {
  return dados.ativo ? ok() : recusa('CP-15', `O ${dados.tipo} ${dados.nome} está inativo. Reative o cadastro para comprar.`)
}

/** CP-23: a mercadoria entra com o lote, ou com um número de série por unidade, quando o produto tem esse controle. */
export function validarRastreioRecebimento(dados: { produto: string; quantidade: number; controlaLote: boolean; controlaSerie: boolean; lote?: string | null; series?: string[] | null }): Resultado {
  if (dados.controlaLote && !dados.lote?.trim()) return recusa('CP-23', `Informe o lote de ${dados.produto}.`)
  if (!dados.controlaSerie) return ok()
  const numeros = (dados.series ?? []).map(numero => numero.trim()).filter(Boolean)
  if (!Number.isInteger(dados.quantidade)) return recusa('CP-23', `${dados.produto} controla número de série. Use quantidades inteiras.`)
  if (numeros.length !== dados.quantidade) return recusa('CP-23', `${dados.produto}: informe ${dados.quantidade} número(s) de série, um por unidade. Foram informados ${numeros.length}.`)
  if (new Set(numeros).size !== numeros.length) return recusa('CP-23', `${dados.produto}: há número de série repetido.`)
  return ok()
}

/** CP-24: a data do recebimento não é futura nem anterior à compra. Receber hoje sempre vale, mesmo com a compra datada para a frente. */
export function validarDataRecebimento(dados: { data: string; dataCompra: string; hoje: string }): Resultado {
  if (dados.data > dados.hoje) return recusa('CP-24', 'A data do recebimento não pode ser futura.')
  if (dados.data < dados.dataCompra && dados.data !== dados.hoje) return recusa('CP-24', 'A data do recebimento não pode ser anterior à data da compra.')
  return ok()
}

/**
 * CP-22: do total líquido de um item, quanto vira custo. Desconto do cabeçalho reduz; frete, seguro, despesas e impostos
 * somados aumentam. Imposto retido não muda o custo: ele é pago ao governo em vez de ao fornecedor.
 */
export function fatorCustoCompra(compra: Record<string, unknown>): number {
  const valor = (campo: string) => Number(compra[campo] || 0), subtotal = valor('subtotal')
  if (!(subtotal > 0)) return 1
  const desconto = Number(compra.desconto_calculado ?? compra.desconto ?? 0)
  return (subtotal - desconto + valor('frete') + valor('seguro') + valor('outras_despesas') + valor('impostos_adicionais')) / subtotal
}

/** CP-20: só se recebe mercadoria de compra confirmada; rascunho (cotação ou compra não confirmada) e cancelada não. */
export function validarRecebimentoCompra(dados: { situacao: string }): Resultado {
  if (dados.situacao === 'cancelada') return recusa('CP-20', 'Compra cancelada não pode ser recebida.', { codigo: 'INVALID_STATE', status: 409 })
  if (dados.situacao === 'rascunho') return recusa('CP-20', 'Confirme a compra antes de receber a mercadoria.', { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}
