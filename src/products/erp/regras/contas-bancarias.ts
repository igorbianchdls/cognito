// Regras de contas bancárias e transferências (catálogo: contas-bancarias.md). Funções puras.
import { ok, primeiraRecusa, recusa, type Resultado } from './resultado'

const dia = (data: string) => data.split('-').reverse().join('/')
/** Maior valor aceito numa transferência: o mesmo limite do chat; acima disso é erro de digitação. */
export const MAIOR_TRANSFERENCIA = 100_000_000

/** CB-10 (aviso, não bloqueia): a transferência deixa a conta de origem com saldo negativo no ERP. */
export function avisoSaldoNegativo(dados: { conta: string; saldo: number; valor: number }): string | null {
  const depois = Math.round((dados.saldo - dados.valor) * 100) / 100
  if (depois >= 0) return null
  const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  return `A conta ${dados.conta} ficará com saldo negativo no ERP (${reais(depois)}; saldo atual ${reais(dados.saldo)}).`
}

/**
 * CB-10, CB-13: a transferência registra dinheiro que já mudou de conta: valor maior que zero, em centavos inteiros e
 * até R$ 100 milhões, com data até hoje (da empresa, GE-01).
 */
export function validarTransferencia(dados: { valor: number; data: string; hoje: string }): Resultado {
  const centavos = dados.valor * 100
  return primeiraRecusa(
    dados.valor > 0 ? ok() : recusa('CB-10', 'O valor da transferência deve ser maior que zero.'),
    Math.abs(centavos - Math.round(centavos)) < 1e-4 ? ok() : recusa('CB-10', 'O valor da transferência deve ter no máximo 2 casas decimais.'),
    dados.valor <= MAIOR_TRANSFERENCIA ? ok() : recusa('CB-10', 'O valor da transferência passa de R$ 100.000.000,00. Confira o valor digitado.'),
    dados.data <= dados.hoje ? ok() : recusa('CB-13', `A data da transferência (${dia(dados.data)}) é futura. Registre só o que já aconteceu.`),
  )
}

/** CB-24: a fatura de um mês que ainda não chegou continua recebendo compras, então não pode ser fechada. */
export function validarFechamentoFatura(dados: { competencia: string; hoje: string }): Resultado {
  return dados.competencia <= dados.hoje.slice(0, 7) ? ok()
    : recusa('CB-24', `A fatura de ${dia(dados.competencia)} ainda não chegou ao mês dela. Feche a partir de 01/${dia(dados.competencia)}.`)
}

/**
 * CB-33: o banco pode creditar um repasse do cartão com valor um pouco diferente do previsto (taxa real diferente da
 * contratada). Acima da tolerância é outro crédito, ou a soma de vários repasses, e a ligação seria errada.
 */
export function validarRepasse(dados: { creditado: number; previsto: number; tolerancia: number }): Resultado {
  const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  return Math.abs(dados.creditado - dados.previsto) <= dados.previsto * dados.tolerancia + 0.001 ? ok()
    : recusa('CB-33', `O crédito de ${reais(dados.creditado)} é muito diferente do repasse previsto de ${reais(dados.previsto)}. A diferença aceita é de até ${Math.round(dados.tolerancia * 100)}%.`)
}

const somaDias = (data: string, dias: number) => new Date(Date.parse(`${data}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10)
/**
 * CB-38: o extrato mostra o que já passou pelo banco. Aceita até 5 dias à frente, porque o banco lança o fim de semana e
 * o feriado com a data do próximo dia útil. Ano fora do razoável é arquivo ou digitação errada.
 */
export function validarDataExtrato(dados: { data: string; hoje: string }): Resultado {
  if (dados.data < '2000-01-01') return recusa('CB-38', `A data do extrato (${dia(dados.data)}) é antiga demais. Confira o ano.`)
  return dados.data <= somaDias(dados.hoje, 5) ? ok()
    : recusa('CB-38', `A data do extrato (${dia(dados.data)}) é futura. O extrato só tem o que já passou pelo banco.`)
}
