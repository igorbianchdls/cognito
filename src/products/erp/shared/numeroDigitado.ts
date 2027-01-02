/** Número digitado no formato brasileiro: "1.234,56", "1234,56" ou "1234.56". Um ponto só é decimal ("1.500" vale 1,5). */
export const AVISO_NUMERO_DIGITADO = 'Não entendi este número. Use vírgula só nos centavos, como 1000,50 ou 1.000,50.'

/** Entrega com ponto decimal ("1234.56"). Null no formato americano ("1,000.50") e quando os separadores não fecham:
 * adivinhar gravaria um valor mil vezes menor. Quem chama avisa com AVISO_NUMERO_DIGITADO. */
export function lerNumeroDigitado(texto: string): string | null {
  const virgulas = texto.split(',').length - 1, pontos = texto.split('.').length - 1
  if (virgulas > 1 || (virgulas && texto.lastIndexOf('.') > texto.indexOf(','))) return null
  if (virgulas) return texto.replace(/\./g, '').replace(',', '.')
  if (pontos > 1) return /^-?\d{1,3}(\.\d{3})+$/.test(texto) ? texto.replace(/\./g, '') : null
  return texto
}
