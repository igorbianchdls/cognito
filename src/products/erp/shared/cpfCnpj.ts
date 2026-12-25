// CPF e CNPJ num lugar só. O CNPJ pode ter letras nas 12 primeiras posições (CNPJ alfanumérico da Receita Federal, em
// uso desde julho de 2026); os 2 dígitos verificadores continuam números. Nunca limpe um CNPJ com /\D/g: isso apaga as
// letras e troca o documento por outro.

const FORMATO_CNPJ = /^[0-9A-Z]{12}[0-9]{2}$/

/** CNPJ (com ou sem letras) ou CPF sem pontuação, em maiúsculas. Texto que não é CNPJ fica só com os dígitos. */
export function limparDocumento(value: unknown) {
  const limpo = String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  // "CPF 529.982.247-25" também tem 14 posições: só é CNPJ se os dígitos verificadores conferirem.
  if (FORMATO_CNPJ.test(limpo) && (!/^CPF\d{11}$/.test(limpo) || digitosCnpj(limpo))) return limpo
  return limpo.replace(/\D/g, '')
}

// Cada posição vale o código ASCII menos 48 (0 a 9 valem eles mesmos; A vale 17). O resto é o cálculo de sempre.
function digitosCnpj(cnpj: string) {
  const check = (size: number) => {
    let sum = 0, weight = size - 7
    for (let i = 0; i < size; i++) { sum += (cnpj.charCodeAt(i) - 48) * weight--; if (weight < 2) weight = 9 }
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  return check(12) === Number(cnpj[12]) && check(13) === Number(cnpj[13])
}

export function validCnpj(value: unknown) {
  const cnpj = limparDocumento(value)
  return FORMATO_CNPJ.test(cnpj) && !/^(\d)\1+$/.test(cnpj) && digitosCnpj(cnpj)
}

export function validCpf(value: unknown) {
  const cpf = limparDocumento(value)
  if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false
  const check = (size: number) => {
    let sum = 0
    for (let i = 0; i < size; i++) sum += Number(cpf[i]) * (size + 1 - i)
    const rest = (sum * 10) % 11
    return rest === 10 ? 0 : rest
  }
  return check(9) === Number(cpf[9]) && check(10) === Number(cpf[10])
}

/** CNPJ ou CPF com a pontuação; outro texto volta como veio. */
export function formatarDocumento(value: unknown) {
  const limpo = limparDocumento(value)
  if (limpo.length === 14) return limpo.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5')
  if (limpo.length === 11) return limpo.replace(/^(.{3})(.{3})(.{3})(.{2})$/, '$1.$2.$3-$4')
  return String(value ?? '')
}
