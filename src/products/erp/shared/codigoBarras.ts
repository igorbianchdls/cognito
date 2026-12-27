// Código de barras (GTIN) na nota: a SEFAZ confere o dígito e o começo do número (rejeições 611 e 882). Código próprio
// da loja não pode ir; sem GTIN, a nota leva "SEM GTIN".

/** GTIN de 8, 12, 13 ou 14 números com o dígito verificador certo. */
export function gtinValido(value: unknown) {
  const codigo = String(value ?? '').trim()
  if (!/^(\d{8}|\d{12,14})$/.test(codigo) || /^0+$/.test(codigo)) return false
  const soma = [...codigo.slice(0, -1)].reverse().reduce((total, n, i) => total + Number(n) * (i % 2 ? 1 : 3), 0)
  return (10 - (soma % 10)) % 10 === Number(codigo.at(-1))
}
/** EAN-13 que começa com 2: numeração interna da loja (balança, etiqueta própria), nunca de fábrica. */
export const codigoInterno = (value: unknown) => /^2\d{12}$/.test(String(value ?? '').trim())
