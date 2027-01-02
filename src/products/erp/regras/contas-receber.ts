// Regras de contas a receber (catálogo: contas-receber.md). Valem igual para contas a pagar (contas-pagar.md):
// a baixa a receber e a baixa a pagar usam a mesma regra. Funções puras.
import { ok, primeiraRecusa, recusa, type Resultado } from './resultado'

/** Antes disso, a data é engano de digitação (ano 0001, 0202...). */
const DATA_MINIMA = '2000-01-01'

const centavos = (valor: number) => Math.round(valor * 100)
const reais = (valor: number) => (centavos(valor) / 100).toFixed(2).replace('.', ',')

/**
 * CR-09, CR-11, CR-12: uma baixa (recebimento ou pagamento) só vale para parcela efetiva, nem cancelada nem paga,
 * com valor maior que zero e no máximo o saldo em aberto. Baixa parcial é permitida.
 */
export function validarBaixa(dados: {
  /** Situação gravada da parcela (aberto, parcial, pago, cancelado...). */
  situacao: string
  /** previsao ou efetivo, do título. */
  tipoLancamento?: string | null
  /** Saldo em aberto da parcela, em reais. */
  saldo: number
  /** Valor da baixa, em reais. */
  valor: number
}): Resultado {
  if (dados.situacao === 'cancelado') return recusa('CR-11', 'Parcela cancelada não pode ser baixada.')
  if (dados.situacao === 'pago') return recusa('CR-11', 'Parcela já está paga.')
  if (dados.tipoLancamento === 'previsao') return recusa('CR-09', 'Efetive a previsão antes de registrar a baixa.')
  return primeiraRecusa(
    centavos(dados.valor) > 0 ? ok() : recusa('CR-12', 'O valor da baixa deve ser maior que zero.'),
    centavos(dados.valor) <= centavos(dados.saldo) ? ok()
      : recusa('CR-12', `O valor (R$ ${reais(dados.valor)}) passa do saldo em aberto da parcela (R$ ${reais(dados.saldo)}).`,
        { detalhes: { valor: centavos(dados.valor) / 100, saldo: centavos(dados.saldo) / 100 } }),
  )
}

/**
 * CR-09: só é previsão o título lançado como previsão que nunca foi efetivado, não veio de venda e não foi utilizado
 * (pagamento, adiantamento, renegociação). Vale para receber e pagar. Antes ficava no banco (BD-31); o banco mantém só
 * a trava do título utilizado.
 */
export function validarPrevisao(dados: { efetivado?: boolean; deVenda?: boolean; utilizado?: boolean }): Resultado {
  if (dados.deVenda) return recusa('CR-09', 'Título gerado por venda não pode ser previsão.')
  if (dados.efetivado) return recusa('CR-09', 'Título efetivado não pode voltar a previsão.')
  if (dados.utilizado) return recusa('CR-09', 'Título já utilizado (pagamento, adiantamento ou renegociação) não pode voltar a previsão.')
  return ok()
}

/**
 * CR-03 (aviso, não bloqueia): título a receber lançado à mão com o mesmo cliente e valor de uma venda confirmada
 * próxima pode ser a mesma cobrança, que a venda já gerou. Há casos legítimos (frete à parte, acerto), por isso só avisa.
 */
export function avisoTituloParecidoComVenda(dados: { vendas: Array<{ numero: string; total: number }> }): string | null {
  if (!dados.vendas.length) return null
  const lista = dados.vendas.slice(0, 3).map(venda => venda.numero).join(', ')
  return `Este cliente já tem venda confirmada com o mesmo valor (${lista}). Se for a mesma cobrança, a venda já gerou a conta a receber; confira antes de lançar de novo.`
}

/**
 * CR-19: a baixa registra dinheiro que já entrou ou saiu, então não pode ter data depois de hoje (da empresa, GE-01).
 * Vale para receber, pagar, abatimento, crédito e renegociação. O que ainda vai acontecer é o vencimento da parcela.
 */
export function validarDataBaixa(dados: { data: string; hoje: string }): Resultado {
  if (dados.data < DATA_MINIMA) return recusa('CR-19', `A data (${dados.data.split('-').reverse().join('/')}) é antiga demais. Confira o ano.`)
  return dados.data <= dados.hoje ? ok()
    : recusa('CR-19', `A data (${dados.data.split('-').reverse().join('/')}) é futura. Registre só o que já aconteceu; para agendar, altere o vencimento da parcela.`)
}

/**
 * CR-23: o abatimento de uma devolução não é dinheiro e não se estorna sozinho: a mercadoria já voltou, e o estorno
 * recriaria a dívida do cliente.
 * CR-24: a parcela renegociada passou o saldo dela para o acordo; é preciso reverter o acordo antes de mexer nas baixas.
 */
export function validarEstorno(dados: { origem?: string | null; acordo?: string | null }): Resultado {
  if (dados.acordo) return recusa('CR-24', `Esta parcela foi renegociada em "${dados.acordo}". Reverta o acordo antes de estornar a baixa.`, { codigo: 'INVALID_STATE', status: 409 })
  return dados.origem !== 'devolucao' ? ok()
    : recusa('CR-23', 'Este lançamento é o abatimento de uma devolução e não pode ser estornado: a mercadoria já voltou e a dívida reapareceria. Se o cliente ficou com a mercadoria, registre uma nova venda.', { codigo: 'INVALID_STATE', status: 409 })
}
