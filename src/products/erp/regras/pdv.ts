// Regras do PDV, a frente de caixa (catálogo: pdv.md). Funções puras. Valores em reais; as contas são feitas em centavos.
import { ok, recusa, type Resultado } from './resultado'

const centavos = (valor: number) => Math.round(valor * 100)
const reais = (valor: number) => `R$ ${valor.toFixed(2).replace('.', ',')}`

export const TIPOS_PAGAMENTO_PDV = ['dinheiro', 'pix', 'cartao_debito', 'cartao_credito', 'crediario', 'outro'] as const
export type TipoPagamentoPdv = typeof TIPOS_PAGAMENTO_PDV[number]
export const NOME_PAGAMENTO_PDV: Record<TipoPagamentoPdv, string> = {
  dinheiro: 'Dinheiro', pix: 'Pix', cartao_debito: 'Cartão de débito', cartao_credito: 'Cartão de crédito', crediario: 'Crediário', outro: 'Outro',
}

/** PDV-01: só se vende e movimenta dinheiro com o turno aberto, e só o operador dono dele. */
export function validarTurnoDoOperador(turno: { situacao: string; operadorId: number } | null | undefined, operadorId: number): Resultado {
  if (!turno || turno.situacao !== 'aberto') return recusa('PDV-01', 'Abra o caixa antes de continuar.', { codigo: 'INVALID_STATE', status: 409 })
  return turno.operadorId === operadorId ? ok()
    : recusa('PDV-01', 'Este caixa foi aberto por outra pessoa.', { codigo: 'ACCESS_DENIED', status: 403 })
}

/** PDV-02: um turno aberto por caixa e um por operador. */
export function validarAberturaDeTurno(dados: { caixaAtivo: boolean; caixaAberto: boolean; operadorComTurno: boolean }): Resultado {
  if (!dados.caixaAtivo) return recusa('PDV-02', 'Este caixa está desativado.', { codigo: 'INVALID_STATE', status: 409 })
  if (dados.operadorComTurno) return recusa('PDV-02', 'Você já tem um caixa aberto. Feche-o antes de abrir outro.', { codigo: 'INVALID_STATE', status: 409 })
  if (dados.caixaAberto) return recusa('PDV-02', 'Este caixa já está aberto por outra pessoa.', { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}

export type PagamentoPdv = { tipo: TipoPagamentoPdv; valor: number; recebido?: number }
/** Quanto entrou de dinheiro a mais do que o valor cobrado em dinheiro. */
export function trocoDaVenda(pagamentos: PagamentoPdv[]) {
  return pagamentos.reduce((soma, p) => soma + (p.tipo === 'dinheiro' ? centavos(p.recebido ?? p.valor) - centavos(p.valor) : 0), 0) / 100
}
/**
 * PDV-03: os pagamentos somam o total da venda. PDV-04: só o dinheiro gera troco (recebido maior que o valor).
 * `valor` é o que quita a venda; `recebido`, o que o cliente entregou.
 */
export function validarPagamentosPdv(dados: { total: number; pagamentos: PagamentoPdv[] }): Resultado {
  for (const p of dados.pagamentos) {
    if (centavos(p.valor) <= 0) return recusa('PDV-03', `Informe um valor maior que zero em ${NOME_PAGAMENTO_PDV[p.tipo]}.`)
    const diferenca = centavos(p.recebido ?? p.valor) - centavos(p.valor)
    if (diferenca > 0 && p.tipo !== 'dinheiro') return recusa('PDV-04', `Só o dinheiro tem troco: em ${NOME_PAGAMENTO_PDV[p.tipo]}, cobre o valor exato.`)
    if (diferenca < 0) return recusa('PDV-04', `O valor recebido em ${NOME_PAGAMENTO_PDV[p.tipo]} é menor que o cobrado.`)
  }
  if (dados.pagamentos.filter(p => p.tipo === 'dinheiro').length > 1) return recusa('PDV-04', 'Junte o dinheiro em um só pagamento.')
  const soma = dados.pagamentos.reduce((total, p) => total + centavos(p.valor), 0), falta = centavos(dados.total) - soma
  if (falta > 0) return recusa('PDV-03', `Faltam ${reais(falta / 100)} para completar o pagamento.`, { detalhes: { falta: falta / 100 } })
  if (falta < 0) return recusa('PDV-03', `Os pagamentos passam ${reais(-falta / 100)} do total da venda.`, { detalhes: { excesso: -falta / 100 } })
  return ok()
}

/** PDV-05: crediário só para cliente identificado. Bloqueio e limite de crédito são os da venda (VD-21, VD-22). */
export function validarCrediarioPdv(dados: { temCrediario: boolean; clienteIdentificado: boolean }): Resultado {
  return !dados.temCrediario || dados.clienteIdentificado ? ok() : recusa('PDV-05', 'Escolha o cliente para vender no crediário.')
}

/** PDV-06: não sai da gaveta mais dinheiro do que deveria haver nela (sangria e devolução). */
export function validarSaidaDeDinheiro(dados: { valor: number; esperado: number }): Resultado {
  return centavos(dados.valor) <= centavos(dados.esperado) ? ok()
    : recusa('PDV-06', `O caixa tem ${reais(Math.max(0, dados.esperado))} em dinheiro. Faça um suprimento ou use outro valor.`, { codigo: 'INVALID_STATE', status: 409, detalhes: { disponivel: dados.esperado } })
}

/** PDV-07: desconto acima do limite da pessoa só com autorização de um supervisor. */
export function validarDescontoPdv(dados: { percentual: number; limite: number | null | undefined; autorizado: boolean }): Resultado {
  if (dados.limite === null || dados.limite === undefined || dados.percentual <= dados.limite + 1e-6 || dados.autorizado) return ok()
  return recusa('PDV-07', `Desconto de ${dados.percentual.toFixed(2).replace('.', ',')}% acima do seu limite (${dados.limite.toFixed(2).replace('.', ',')}%). Peça a autorização do supervisor.`,
    { codigo: 'AUTHORIZATION_REQUIRED', status: 409, detalhes: { percentual: dados.percentual, limite: dados.limite } })
}

/** PDV-08: vale o preço do servidor. Se mudou enquanto a venda estava aberta, a pessoa confere antes de finalizar. */
export function validarPrecosDaTela(itens: Array<{ produtoId: number; nome: string; precoTela: number; precoAtual: number }>): Resultado {
  const mudou = itens.filter(item => centavos(item.precoTela) !== centavos(item.precoAtual))
  return !mudou.length ? ok()
    : recusa('PDV-08', `O preço mudou: ${mudou.map(item => `${item.nome} agora custa ${reais(item.precoAtual)}`).join('; ')}. Confira com o cliente e finalize de novo.`,
      { codigo: 'PRICE_CHANGED', status: 409, detalhes: { itens: mudou.map(item => ({ produto_id: item.produtoId, preco: item.precoAtual })) } })
}

export type MovimentoDeCaixa = { sentido: 'entrada' | 'saida'; tipo: TipoPagamentoPdv; valor: number }
/** O que cada forma deveria ter no fechamento. Dinheiro: abertura + entradas + suprimentos − sangrias − devoluções. */
export function esperadoNoFechamento(dados: { abertura: number; suprimentos: number; sangrias: number; transacoes: MovimentoDeCaixa[] }) {
  const soma = new Map<TipoPagamentoPdv, number>([['dinheiro', centavos(dados.abertura) + centavos(dados.suprimentos) - centavos(dados.sangrias)]])
  for (const t of dados.transacoes) soma.set(t.tipo, (soma.get(t.tipo) ?? 0) + (t.sentido === 'entrada' ? 1 : -1) * centavos(t.valor))
  return TIPOS_PAGAMENTO_PDV.filter(tipo => soma.has(tipo)).map(tipo => ({ tipo, esperado: soma.get(tipo)! / 100 }))
}
/** PDV-09: diferença na abertura ou no fechamento exige justificativa. */
export function validarConferencia(linhas: Array<{ tipo: TipoPagamentoPdv; esperado: number; informado: number; justificativa?: string | null }>): Resultado {
  const semMotivo = linhas.filter(l => centavos(l.informado) !== centavos(l.esperado) && !l.justificativa?.trim())
  return !semMotivo.length ? ok()
    : recusa('PDV-09', `Há diferença em ${semMotivo.map(l => NOME_PAGAMENTO_PDV[l.tipo]).join(', ')}. Conte de novo ou explique o motivo.`,
      { codigo: 'JUSTIFICATION_REQUIRED', status: 409, detalhes: { diferencas: semMotivo.map(l => ({ tipo: l.tipo, diferenca: (centavos(l.informado) - centavos(l.esperado)) / 100 })) } })
}

/** Minutos em que um pedido pode ser respondido e em que a autorização dada pode ser usada. */
export const VALIDADE_AUTORIZACAO_MINUTOS = 10
/** PDV-10: a autorização vale uma vez, por 10 minutos, só para o que foi pedido e só para quem pediu. */
export function validarAutorizacao(pedido: { situacao: string; expiraEm: Date | string; assinatura: string; pedidoPor: number } | null | undefined,
  uso: { agora: Date; assinatura: string; pessoaId: number }): Resultado {
  const nao = (mensagem: string) => recusa('PDV-10', mensagem, { codigo: 'AUTHORIZATION_REQUIRED', status: 409 })
  if (!pedido || pedido.pedidoPor !== uso.pessoaId) return nao('Peça a autorização do supervisor.')
  if (pedido.situacao === 'recusado') return nao('O supervisor recusou o pedido.')
  if (pedido.situacao === 'usado') return nao('Esta autorização já foi usada. Peça outra.')
  if (new Date(pedido.expiraEm).getTime() <= uso.agora.getTime()) return nao('A autorização venceu. Peça outra.')
  if (pedido.situacao !== 'autorizado') return nao('O supervisor ainda não respondeu.')
  if (pedido.assinatura !== uso.assinatura) return nao('A autorização é de outra operação ou de outro valor. Peça outra.')
  return ok()
}
/** PDV-10: quem pediu não decide o próprio pedido (o supervisor que opera o caixa autoriza na hora, com registro). */
export function validarDecisao(pedido: { situacao: string; expiraEm: Date | string; pedidoPor: number }, uso: { agora: Date; pessoaId: number }): Resultado {
  if (pedido.situacao !== 'aguardando') return recusa('PDV-10', 'Este pedido já foi respondido.', { codigo: 'INVALID_STATE', status: 409 })
  if (new Date(pedido.expiraEm).getTime() <= uso.agora.getTime()) return recusa('PDV-10', 'O pedido venceu. O operador precisa pedir de novo.', { codigo: 'INVALID_STATE', status: 409 })
  if (pedido.pedidoPor === uso.pessoaId) return recusa('PDV-10', 'Outra pessoa precisa autorizar o seu pedido.', { codigo: 'ACCESS_DENIED', status: 403 })
  return ok()
}

/**
 * Estados que, pela pesquisa de dezembro de 2026, exigem ou podem exigir que o pagamento eletrônico seja integrado à nota.
 * Fonte: resumos de busca, sem confirmação na legislação de cada estado. É só um aviso: quem confirma é o contador da empresa.
 */
const UF_EXIGE = ['RS', 'MT', 'PB', 'GO', 'CE'], UF_DUVIDA = ['SC', 'PE', 'AL', 'MS', 'RN', 'BA', 'ES', 'PR', 'SP', 'MG', 'DF']
export function avisoDoEstado(uf: string | null | undefined): { nivel: 'exige' | 'duvida' | 'sem_registro'; mensagem: string } {
  if (uf && UF_EXIGE.includes(uf)) return { nivel: 'exige', mensagem: `Encontramos indicação de que ${uf} exige, em vários casos, a maquininha integrada à nota. A frente de caixa ainda não é integrada: confirme com o seu contador antes de usar.` }
  if (uf && UF_DUVIDA.includes(uf)) return { nivel: 'duvida', mensagem: `As informações sobre ${uf} são contraditórias quanto à maquininha integrada à nota. Confirme com o seu contador antes de usar.` }
  return { nivel: 'sem_registro', mensagem: `Não encontramos exigência de maquininha integrada${uf ? ` em ${uf}` : ''}, mas a regra pode ter mudado. Confirme com o seu contador antes de usar.` }
}
/** PDV-11: o PDV só funciona depois de um administrador confirmar a regra do estado da empresa. */
export function validarPdvAtivo(dados: { liberado: boolean; ufConfirmada: string | null; ufAtual: string | null }): Resultado {
  if (!dados.liberado) return recusa('PDV-11', 'A frente de caixa ainda não está disponível para esta empresa.', { codigo: 'ACCESS_DENIED', status: 403 })
  if (!dados.ufConfirmada || (dados.ufAtual && dados.ufConfirmada !== dados.ufAtual))
    return recusa('PDV-11', 'Um administrador precisa ativar a frente de caixa em Frente de caixa › Caixas.', { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}
