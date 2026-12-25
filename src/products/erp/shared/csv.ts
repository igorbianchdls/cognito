// Células dos CSV exportados pelo ERP (separador ;). Texto que começa como fórmula (= + - @, tabulação) ganha um apóstrofo:
// senão a planilha executaria, por exemplo, um nome de cliente "=HYPERLINK(…)". Números e telefones ficam como estão.
const SEM_FORMULA = /^[+-]?[\d\s().,/-]+%?$/

export function csvText(value: unknown) {
  const text = String(value ?? '')
  return /^\s*[=+\-@]|^[\t\r]/.test(text) && !SEM_FORMULA.test(text) ? `'${text}` : text
}

export const csvCell = (value: unknown) => `"${csvText(value).replaceAll('"', '""')}"`
