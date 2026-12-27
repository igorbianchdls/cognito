// Inscrição estadual: tamanho, começo e dígito verificador de cada estado (roteiro de crítica do Sintegra). Serve para
// avisar de um número digitado errado; quem decide se a inscrição existe e está ativa é a SEFAZ. Por isso, onde o ERP
// usa esta conferência, ela é aviso e não impede a nota.

const seq = (from: number, to: number) => { const out: number[] = []; for (let i = from; i >= to; i--) out.push(i); return out }
/** Soma dos dígitos multiplicados pelos pesos (os que passam do tamanho dos pesos ficam de fora). */
const soma = (ie: string, pesos: number[]) => pesos.reduce((total, peso, i) => total + Number(ie[i]) * peso, 0)
/** Módulo 11: resto 0 ou 1 vira 0; o resto é 11 menos ele. */
const mod11 = (ie: string, pesos: number[]) => { const resto = soma(ie, pesos) % 11; return resto < 2 ? 0 : 11 - resto }
/** Módulo 11 de Rondônia e da inscrição antiga de Pernambuco: 10 e 11 viram 0 e 1. */
const mod11Volta = (ie: string, pesos: number[]) => (11 - (soma(ie, pesos) % 11)) % 10
/** Confere os dígitos a partir da posição dada, um depois do outro; cada lista de pesos é de um dígito. */
const digitos = (ie: string, ...listas: number[][]) => listas.every((pesos) => mod11(ie, pesos) === Number(ie[pesos.length]))

const NOVE = seq(9, 2), OITO_E_NOVE = [seq(8, 2), seq(9, 2)] as const
/** Nove números com um dígito no fim, o formato mais comum. */
const comum = (inicio = '') => (ie: string) => new RegExp(`^(${inicio})\\d+$`).test(ie) && ie.length === 9 && digitos(ie, NOVE)
const treze = (inicio: string) => (ie: string) => ie.length === 13 && ie.startsWith(inicio) && digitos(ie, [4, 3, 2, ...NOVE], [5, 4, 3, 2, ...NOVE])

function amapa(ie: string) {
  if (!/^03\d{7}$/.test(ie)) return false
  const numero = Number(ie.slice(0, 8)), [extra, onze] = numero <= 3017000 ? [5, 0] : numero <= 3019022 ? [9, 1] : [0, 0]
  const digito = 11 - ((extra + soma(ie, NOVE)) % 11)
  return (digito === 10 ? 0 : digito === 11 ? onze : digito) === Number(ie[8])
}
/** O segundo dígito é calculado antes, e o módulo (10 ou 11) depende do primeiro número (8 posições) ou do segundo (9). */
function bahia(ie: string) {
  if (!/^\d{8,9}$/.test(ie)) return false
  const base = ie.slice(0, -2), modulo = '679'.includes(ie[ie.length - 8]) ? 11 : 10
  const calcular = (texto: string) => { const resto = soma(texto, seq(texto.length + 1, 2)) % modulo; return resto === 0 || (modulo === 11 && resto === 1) ? 0 : modulo - resto }
  const segundo = calcular(base), primeiro = calcular(base + segundo)
  return ie.endsWith(`${primeiro}${segundo}`)
}
function goias(ie: string) {
  if (!/^(1[015]|2\d)\d{7}$/.test(ie)) return false
  const resto = soma(ie, NOVE) % 11, numero = Number(ie.slice(0, 8))
  return (resto === 0 ? 0 : resto === 1 ? (numero >= 10103105 && numero <= 10119997 ? 1 : 0) : 11 - resto) === Number(ie[8])
}
function minasGerais(ie: string) {
  if (!/^\d{13}$/.test(ie)) return false
  const comZero = ie.slice(0, 3) + '0' + ie.slice(3, 11)
  const total = [...comZero].reduce((acc, n, i) => { const produto = Number(n) * (i % 2 ? 2 : 1); return acc + Math.floor(produto / 10) + (produto % 10) }, 0)
  return (10 - (total % 10)) % 10 === Number(ie[11]) && digitos(ie, [3, 2, 11, 10, ...NOVE])
}
/** A inscrição de 12 números tem um dígito no meio (9ª posição) e outro no fim; a do produtor rural começa com P. */
function saoPaulo(ie: string) {
  const meio = (texto: string) => (soma(texto, [1, 3, 4, 5, 6, 7, 8, 10]) % 11) % 10 === Number(texto[8])
  if (/^P\d{12}$/.test(ie)) return meio(ie.slice(1))
  return /^\d{12}$/.test(ie) && meio(ie) && (soma(ie, [3, 2, 10, ...NOVE]) % 11) % 10 === Number(ie[11])
}

const REGRAS: Record<string, (ie: string) => boolean> = {
  AC: treze('01'), AL: comum('24'), AP: amapa, AM: comum(), BA: bahia, CE: comum(), DF: treze('07'), ES: comum(), GO: goias, MA: comum('12'),
  MG: minasGerais, MS: comum('28|50'),
  MT: ie => /^\d{9,11}$/.test(ie) && digitos(ie.padStart(11, '0'), [3, 2, ...NOVE]),
  PA: comum('15|7[5-9]'), PB: comum(),
  PE: ie => (/^\d{9}$/.test(ie) && digitos(ie, ...OITO_E_NOVE)) || (/^\d{14}$/.test(ie) && mod11Volta(ie, [5, 4, 3, 2, 1, ...NOVE]) === Number(ie[13])),
  PI: comum(),
  PR: ie => /^\d{10}$/.test(ie) && digitos(ie, [3, 2, ...seq(7, 2)], [4, 3, 2, ...seq(7, 2)]),
  RJ: ie => /^\d{8}$/.test(ie) && digitos(ie, [2, ...seq(7, 2)]),
  RN: ie => /^20\d{7,8}$/.test(ie) && digitos(ie, seq(ie.length, 2)),
  RO: ie => /^\d{14}$/.test(ie) && mod11Volta(ie, [6, 5, 4, 3, 2, ...NOVE]) === Number(ie[13]),
  RR: ie => /^24\d{7}$/.test(ie) && soma(ie, [1, 2, 3, 4, 5, 6, 7, 8]) % 9 === Number(ie[8]),
  RS: ie => /^\d{10}$/.test(ie) && digitos(ie, [2, ...NOVE]),
  SC: comum(), SE: comum(), SP: saoPaulo,
  // Onze números é o formato antigo: a 3ª e a 4ª posições dizem o tipo da empresa e não entram na conta.
  TO: ie => comum()(ie) || (/^\d{2}(0[123]|99)\d{7}$/.test(ie) && digitos(ie.slice(0, 2) + ie.slice(4), NOVE)),
}

/** Confere a inscrição estadual (com ou sem pontuação) no estado. UF desconhecida ou texto vazio: falso. */
export function inscricaoEstadualValida(value: unknown, uf: unknown) {
  const ie = String(value ?? '').toUpperCase().replace(/[^0-9P]/g, ''), regra = REGRAS[String(uf ?? '').trim().toUpperCase()]
  return Boolean(ie && regra && !/^0+$/.test(ie) && regra(ie))
}
