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

/** CP-13: só compra efetiva gera conta a pagar; cotação e pedido precisam ser confirmados antes. (Antes no banco, BD-42.) */
export function validarContaPagarDaCompra(dados: { tipoMovimento: string }): Resultado {
  return dados.tipoMovimento === 'compra' ? ok()
    : recusa('CP-13', 'Só compra confirmada gera conta a pagar. Confirme a cotação ou o pedido antes.', { codigo: 'INVALID_STATE', status: 409 })
}

/** CP-20: só se recebe mercadoria de compra confirmada; rascunho (cotação ou compra não confirmada) e cancelada não. */
export function validarRecebimentoCompra(dados: { situacao: string }): Resultado {
  if (dados.situacao === 'cancelada') return recusa('CP-20', 'Compra cancelada não pode ser recebida.', { codigo: 'INVALID_STATE', status: 409 })
  if (dados.situacao === 'rascunho') return recusa('CP-20', 'Confirme a compra antes de receber a mercadoria.', { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}
