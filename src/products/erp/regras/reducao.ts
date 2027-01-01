// Conta de "cancelar o que falta" (VD-45, CP-32) e da devolução de parte da compra (CP-40). Função pura, em centavos.

/**
 * De que parcelas sai a redução, na ordem recebida (as últimas a vencer primeiro). Nenhuma fica abaixo do que já foi pago,
 * abatido ou renegociado. `falta` é o que não coube no saldo em aberto.
 */
export function distribuirReducao(parcelas: Array<{ id: number; abertoCentavos: number }>, reducaoCentavos: number): { cortes: Map<number, number>; falta: number } {
  const cortes = new Map<number, number>()
  let falta = reducaoCentavos
  for (const parcela of parcelas) {
    const corte = Math.min(falta, Math.max(parcela.abertoCentavos, 0))
    if (corte > 0) cortes.set(parcela.id, corte)
    falta -= corte
  }
  return { cortes, falta }
}
