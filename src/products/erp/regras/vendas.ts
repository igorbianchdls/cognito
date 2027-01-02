// Regras de vendas (catálogo: vendas.md). Funções puras.
import { ok, recusa, type Recusa, type Resultado } from './resultado'

/**
 * VD-30: só se entrega (atende) venda confirmada com entrega pendente ou parcial.
 * Mesma regra e mesma mensagem para a entrega total (chat) e a parcial (tela).
 */
export function validarEntrega(venda: { situacao: string; entrega: string }): Resultado {
  return venda.situacao === 'confirmada' && ['pendente', 'parcial'].includes(venda.entrega) ? ok()
    : recusa('VD-30', 'Venda precisa estar confirmada e com entrega pendente para atender.', { codigo: 'INVALID_STATE', status: 409 })
}

// ---------------------------------------------------------------- regras comerciais (etapa 3)

/** VD-21: cliente com bloqueio comercial não compra. */
export function validarClienteLiberado(cliente: { bloqueado: boolean; motivo?: string | null }): Resultado {
  return !cliente.bloqueado ? ok()
    : recusa('VD-21', `Cliente bloqueado para vendas: ${cliente.motivo?.trim() || 'sem motivo informado'}.`, { codigo: 'CUSTOMER_BLOCKED', status: 409 })
}

const reais = (valor: number) => Math.round(valor * 100) / 100

/** Quanto a venda passa do limite de crédito (em aberto + venda − limite), ou null se não passa ou não há limite. */
export function excessoDeCredito(dados: { limite: number | null | undefined; emAberto: number; valorVenda: number }) {
  if (dados.limite === null || dados.limite === undefined) return null
  const exposicao = reais(dados.emAberto + dados.valorVenda)
  if (exposicao <= dados.limite) return null
  return { limite: dados.limite, em_aberto: reais(dados.emAberto), venda: reais(dados.valorVenda), excedente: reais(exposicao - dados.limite) }
}

/**
 * VD-22, VD-23: o em aberto do cliente mais esta venda não passa do limite de crédito (sem limite cadastrado, não há trava).
 * Acima do limite, só passa com motivo informado e por quem gerencia o financeiro.
 */
export function validarCredito(dados: {
  limite: number | null | undefined; emAberto: number; valorVenda: number
  motivoLiberacao?: string | null; podeLiberar?: boolean
}): Resultado {
  const excesso = excessoDeCredito(dados)
  if (!excesso) return ok()
  if (!dados.motivoLiberacao?.trim()) {
    return recusa('VD-22',
      `Limite de crédito excedido em ${excesso.excedente.toFixed(2)} (limite ${excesso.limite.toFixed(2)}, em aberto ${excesso.em_aberto.toFixed(2)}, venda ${excesso.venda.toFixed(2)}). Quem gerencia o financeiro pode liberar informando o motivo.`,
      { codigo: 'CREDIT_LIMIT_EXCEEDED', status: 409, detalhes: excesso })
  }
  if (!dados.podeLiberar) {
    return recusa('VD-23', 'Somente quem gerencia o financeiro pode liberar venda acima do limite de crédito.', { codigo: 'ACCESS_DENIED', status: 403, detalhes: excesso })
  }
  return ok()
}

/** Preço da faixa da tabela de preço para o item (null: item fora da tabela). */
export type PrecoTabela = { preco: number; precoMinimo: number | null; descontoMaximo: number | null }

/** VD-15: com tabela de preço, o preço líquido por unidade não fica abaixo do mínimo e o desconto não passa do máximo da tabela. */
export function validarPrecoTabela(dados: { posicao: number; tabela: PrecoTabela | null; quantidade: number; bruto: number; desconto: number }): Resultado {
  const { tabela, posicao } = dados
  if (!tabela) return ok()
  const liquidoUnitario = (dados.bruto - dados.desconto) / dados.quantidade
  if (tabela.precoMinimo !== null && liquidoUnitario + 1e-9 < tabela.precoMinimo) {
    return recusa('VD-15', `Item ${posicao}: preço líquido abaixo do mínimo da tabela (${tabela.precoMinimo.toFixed(2)}).`)
  }
  if (tabela.descontoMaximo !== null && tabela.preco > 0) {
    const percentual = (1 - liquidoUnitario / tabela.preco) * 100
    if (percentual > tabela.descontoMaximo + 1e-6) {
      return recusa('VD-15', `Item ${posicao}: desconto de ${percentual.toFixed(2)}% acima do máximo da tabela (${tabela.descontoMaximo}%).`)
    }
  }
  return ok()
}

/** VD-16: o desconto total (itens + venda) sobre o valor bruto não passa do máximo permitido ao vendedor. */
export function validarDescontoVendedor(dados: { descontoMaximo: number | null | undefined; bruto: number; desconto: number }): Resultado {
  if (dados.descontoMaximo == null || dados.bruto <= 0 || dados.desconto <= 0) return ok()
  const percentual = Math.round(dados.desconto / dados.bruto * 10000) / 100
  return percentual <= dados.descontoMaximo ? ok()
    : recusa('VD-16', `Desconto de ${percentual.toFixed(2)}% acima do máximo permitido para você (${dados.descontoMaximo.toFixed(2)}%).`,
      { codigo: 'DISCOUNT_LIMIT_EXCEEDED', status: 403, detalhes: { desconto_percentual: percentual, desconto_maximo_percentual: dados.descontoMaximo } })
}

const dia = (data: string) => data.split('-').reverse().join('/')

/**
 * VD-29: confirmar baixa o estoque e gera a cobrança agora, então a venda não pode ter data depois de hoje (da empresa).
 * A venda gerada por contrato pode ser faturada antes da competência.
 */
export function validarDataConfirmacao(dados: { dataVenda: string; hoje: string; deContrato?: boolean }): Resultado {
  return dados.deContrato || dados.dataVenda <= dados.hoje ? ok()
    : recusa('VD-29', `A data da venda (${dia(dados.dataVenda)}) é futura. Corrija a data ou confirme a partir desse dia.`, { status: 409 })
}

/** VD-63: a parcela não vence antes da data da venda (nasceria vencida). */
export function validarVencimentosDaVenda(dados: { dataVenda: string; vencimentos: string[] }): Resultado {
  const posicao = dados.vencimentos.findIndex(vencimento => vencimento < dados.dataVenda)
  return posicao < 0 ? ok()
    : recusa('VD-63', `A parcela ${posicao + 1} vence em ${dia(dados.vencimentos[posicao])}, antes da data da venda (${dia(dados.dataVenda)}).`)
}

/** VD-66 e CT-15: a categoria que classifica uma venda ou um contrato é de receita, ativa e sem subcategorias. */
export function validarCategoriaDeReceita(dados: { encontrada: boolean; tipo: string | null; serve: boolean }): Resultado {
  if (dados.serve) return ok()
  return recusa('VD-66', !dados.encontrada ? 'Categoria não encontrada nesta empresa.'
    : dados.tipo !== 'receita' ? 'Escolha uma categoria de receita. Com uma de despesa, a venda sairia das receitas na DRE.'
      : 'Escolha uma categoria de receita ativa e que não tenha subcategorias.', { codigo: 'INVALID_REFERENCE' })
}

// ---------------------------------------------------------------- orçamento (etapa 4)

/** Situações comerciais do orçamento (proposta). */
export const SITUACOES_ORCAMENTO = ['em_andamento', 'enviada', 'aprovado', 'recusado', 'convertido', 'cancelado'] as const
export type SituacaoOrcamento = typeof SITUACOES_ORCAMENTO[number]

/** Normaliza a situação gravada (aceita nomes antigos como "aprovada", "em_aberto"). */
export function situacaoOrcamento(valor: unknown): SituacaoOrcamento {
  const apelidos: Record<string, SituacaoOrcamento> = { em_aberto: 'em_andamento', aprovada: 'aprovado', recusada: 'recusado', cancelada: 'cancelado' }
  const bruto = String(valor || 'em_andamento')
  return apelidos[bruto] || (SITUACOES_ORCAMENTO.includes(bruto as SituacaoOrcamento) ? bruto as SituacaoOrcamento : 'em_andamento')
}

/** VD-01: recusado, convertido ou cancelado é orçamento encerrado. */
export function orcamentoEncerrado(situacao: unknown): boolean {
  return ['recusado', 'convertido', 'cancelado'].includes(situacaoOrcamento(situacao))
}

/** VD-02: orçamento com validade antes de hoje (da empresa, GE-01) está vencido. */
export function validarOrcamentoVigente(dados: { validade?: string | null; hoje: string }): Resultado {
  return !dados.validade || dados.validade >= dados.hoje ? ok()
    : recusa('VD-02', 'Orçamento vencido. Renove a validade no orçamento antes de enviar, aprovar ou converter.', { codigo: 'QUOTE_EXPIRED', status: 409 })
}

export type AcaoOrcamento = 'enviar' | 'aprovar' | 'recusar' | 'cancelar'

/**
 * VD-01, VD-02, VD-03: encerrado não aceita nenhuma ação; enviar e aprovar exigem orçamento vigente;
 * aprovado não volta para enviado.
 */
export function validarAcaoOrcamento(dados: { acao: AcaoOrcamento; situacao: unknown; cancelado?: boolean; validade?: string | null; hoje: string }): Resultado {
  if (dados.cancelado || orcamentoEncerrado(dados.situacao)) {
    return recusa('VD-01', 'Orçamento encerrado não pode ser alterado.', { codigo: 'INVALID_STATE', status: 409 })
  }
  if (dados.acao === 'enviar' || dados.acao === 'aprovar') {
    const vigente = validarOrcamentoVigente(dados)
    if (!vigente.ok) return vigente
  }
  if (dados.acao === 'enviar' && !['em_andamento', 'enviada'].includes(situacaoOrcamento(dados.situacao))) {
    return recusa('VD-03', 'Orçamento aprovado não pode voltar para enviado.', { codigo: 'INVALID_STATE', status: 409 })
  }
  return ok()
}

/** Situação do orçamento depois da ação. */
export function situacaoAposAcaoOrcamento(acao: AcaoOrcamento): SituacaoOrcamento {
  return ({ enviar: 'enviada', aprovar: 'aprovado', recusar: 'recusado', cancelar: 'cancelado' } as const)[acao]
}

// ---------------------------------------------------------------- cancelar e devolver (etapa 5)

/**
 * VD-41, VD-42, VD-43: venda confirmada não é cancelada direto se tiver devolução, mercadoria entregue,
 * nota fiscal ativa, cobrança ativa ou pagamento. Recebe só os fatos já conferidos (na ordem das consultas).
 */
export function validarCancelamentoVenda(fatos: {
  temDevolucao?: boolean; temEntrega?: boolean; temNotaAtiva?: boolean; temCobrancaAtiva?: boolean; temPagamento?: boolean
}): Resultado {
  if (fatos.temDevolucao) return recusa('VD-41', 'Esta venda possui devolução registrada e não pode ser cancelada diretamente. Se ainda falta entregar parte dela, use "Cancelar o que falta". Para encerrar o saldo, use o abatimento ou aplique o crédito nas parcelas da própria venda.', { codigo: 'SALE_HAS_RETURNS', status: 409 })
  if (fatos.temEntrega) return recusa('VD-42', 'Esta venda já possui mercadoria entregue. Registre a devolução e seu tratamento financeiro; o cancelamento direto não está disponível. Se ainda falta entregar parte dela, use "Cancelar o que falta".', { codigo: 'SALE_HAS_DELIVERIES', status: 409 })
  if (fatos.temNotaAtiva) return recusa('VD-43', 'Cancele ou exclua a nota fiscal antes de cancelar a venda.')
  if (fatos.temCobrancaAtiva) return recusa('VD-43', 'Cancele a cobrança ativa antes de cancelar a venda.')
  if (fatos.temPagamento) return recusa('VD-43', 'Venda com pagamento não pode ser cancelada sem estorno.')
  return ok()
}

/**
 * VD-45: cancelar o que falta vale para venda confirmada e entregue em parte, com ou sem devolução. O que já saiu fica
 * como está. A nota de produtos cita a venda inteira, e a cobrança cita a parcela: as duas precisam ser canceladas antes.
 */
export function validarCancelamentoRestante(fatos: { situacao?: string; entrega?: string; desfazendo?: boolean; temNotaAtiva?: boolean; temCobrancaAtiva?: boolean; semSaldoCentavos?: number }): Resultado {
  if (fatos.situacao !== undefined && (fatos.situacao !== 'confirmada' || fatos.entrega !== 'parcial'))
    return recusa('VD-45', fatos.situacao === 'confirmada' && fatos.entrega === 'pendente'
      ? 'Nada foi entregue ainda. Cancele a venda inteira.' : 'Só dá para cancelar o que falta de uma venda confirmada e entregue em parte.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.desfazendo) return recusa('VD-45', 'Esta venda está sendo desfeita. Conclua essa operação antes.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.temNotaAtiva) return recusa('VD-45', 'A nota fiscal desta venda inclui o que não foi entregue. Cancele a nota antes e emita outra depois, só com o que saiu.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.temCobrancaAtiva) return recusa('VD-45', 'Cancele a cobrança ativa da parcela antes de cancelar o que falta.', { codigo: 'INVALID_STATE', status: 409 })
  if (fatos.semSaldoCentavos) return recusa('VD-45', `O cliente já pagou parte do que falta entregar: R$ ${(fatos.semSaldoCentavos / 100).toFixed(2).replace('.', ',')} a mais que o valor em aberto. Estorne o recebimento antes e registre de novo só o que ele deve.`, { codigo: 'INVALID_STATE', status: 409 })
  return ok()
}

/** VD-51: produto devolve só o entregue ainda não devolvido; serviço, o vendido ainda não devolvido. */
export function validarQuantidadeDevolucao(dados: { posicao: number; quantidade: number; limite: number; ehProduto: boolean }): Resultado {
  if (dados.quantidade <= dados.limite + 1e-9) return ok()
  return recusa('VD-51', dados.ehProduto
    ? `Item ${dados.posicao}: só ${dados.limite} unidade(s) entregue(s) ainda podem ser devolvidas. Itens não entregues: cancele a venda ou o que falta dela.`
    : `Item ${dados.posicao}: só ${dados.limite} unidade(s) ainda podem ser devolvidas.`)
}

/** VD-53: no tratamento "abater", o em aberto da venda precisa cobrir o valor devolvido (em centavos). */
export function validarAbatimentoDevolucao(dados: { emAbertoCentavos: number; totalCentavos: number }): Resultado {
  return dados.emAbertoCentavos >= dados.totalCentavos ? ok()
    : recusa('VD-53', `A venda tem ${(dados.emAbertoCentavos / 100).toFixed(2)} em aberto, menos que a devolução (${(dados.totalCentavos / 100).toFixed(2)}). Use crédito ou reembolso.`, { status: 409 })
}

/**
 * VD-01, VD-02 na conversão: orçamento encerrado (ou cancelado/excluído) não vira venda; vencido precisa renovar a validade.
 * Antes ficava no banco (BD-30, gatilho validar_conversao_proposta).
 */
export function validarConversaoOrcamento(dados: { situacao: unknown; cancelado?: boolean; validade?: string | null; hoje: string }): Resultado {
  if (dados.cancelado || orcamentoEncerrado(dados.situacao)) {
    return recusa('VD-01', 'Orçamento encerrado não pode ser convertido.', { codigo: 'INVALID_STATE', status: 409 })
  }
  return validarOrcamentoVigente(dados)
}

// ---------------------------------------------------------------- origem entre documentos (etapa 9, antes no banco: BD-42)

/** VD-09: orçamento vira pedido ou venda; pedido vira venda. Nenhuma outra conversão vale. */
export function validarOrigemDocumento(dados: { tipoOrigem: string; tipoNovo: string }): Resultado {
  const valida = (dados.tipoOrigem === 'orcamento' && ['pedido', 'venda'].includes(dados.tipoNovo))
    || (dados.tipoOrigem === 'pedido' && dados.tipoNovo === 'venda')
  return valida ? ok() : recusa('VD-09', 'Conversão inválida: orçamento vira pedido ou venda, e pedido vira venda.', { codigo: 'INVALID_STATE', status: 409 })
}

/** VD-08: só venda gera conta a receber; orçamento e pedido precisam ser convertidos em venda antes de confirmar. */
export function validarConfirmacaoFinanceira(dados: { tipoDocumento: string }): Resultado {
  if (dados.tipoDocumento === 'orcamento') return recusa('VD-08', 'Converta o orçamento em venda antes de confirmar o financeiro.')
  if (dados.tipoDocumento !== 'venda') return recusa('VD-08', 'Converta o pedido em venda antes de confirmar o financeiro.')
  return ok()
}

// ---------------------------------------------------------------- tipo da venda (como no Conta Azul)

export type TipoItemVenda = 'produto' | 'servico'

/**
 * VD-26: a venda pode ter produtos e serviços juntos (como no Conta Azul). O tipo gravado (`tipo_item`) só resume os
 * itens: 'servico' quando todos são serviços, 'produto' quando há algum produto. Sem itens, vale o informado.
 * As listas de vendas de produtos e de serviços filtram pelos itens, então a venda mista aparece nas duas.
 */
export function tipoDaVenda(dados: { itens: TipoItemVenda[]; informado?: unknown }): { ok: true; tipo: TipoItemVenda } | Recusa {
  const informado = dados.informado === 'produto' || dados.informado === 'servico' ? dados.informado : undefined
  if (dados.informado != null && dados.informado !== '' && !informado) return recusa('VD-26', 'Tipo da venda inválido: use produto ou servico.')
  if (!dados.itens.length) return { ok: true, tipo: informado ?? 'produto' }
  return { ok: true, tipo: dados.itens.includes('produto') ? 'produto' : 'servico' }
}

/**
 * VD-27: com "Verificar estoque ao criar venda" ligado (Configurações › Estoque), a venda não
 * pede mais do que o disponível (físico − reservado) dos produtos que controlam estoque e não
 * aceitam estoque negativo. Orçamento não verifica.
 */
export function validarEstoqueNaVenda(itens: Array<{ posicao: number; nome: string; quantidade: number; disponivel: number }>): Resultado {
  const falta = itens.find(item => item.quantidade > item.disponivel)
  return !falta ? ok()
    : recusa('VD-27', `Item ${falta.posicao}: estoque insuficiente de ${falta.nome}. Disponível: ${Math.max(0, falta.disponivel)}.`,
      { codigo: 'INSUFFICIENT_STOCK', status: 409, detalhes: { item: falta.posicao, disponivel: falta.disponivel } })
}

// ---------------------------------------------------------------- desfazer e reembolsar (com ou sem PDV)

/**
 * VD-52: quanto de cada item foi pago, em centavos, já com a parte dele no desconto da venda (sem frete). Divide pelo
 * acumulado: a soma dos itens é exatamente o que os produtos e serviços custaram, e item de valor zero fica em zero.
 */
export function liquidosDosItens(dados: { itens: { id: number; total: number }[]; subtotal: number; total: number; frete: number }): Map<number, number> {
  const c = (valor: number) => Math.round(valor * 100)
  const subtotal = c(dados.subtotal), pago = Math.max(c(dados.total) - c(dados.frete), 0)
  let bruto = 0, anterior = 0
  return new Map(dados.itens.map(item => {
    bruto += c(item.total)
    const ate = subtotal > 0 ? Math.round(bruto * pago / subtotal) : 0, liquido = ate - anterior
    anterior = ate
    return [item.id, liquido]
  }))
}

/**
 * VD-52: valor da devolução de um item, em centavos. Calcula pelo acumulado: devolver aos poucos soma exatamente o que
 * devolver tudo de uma vez somaria, sem perder centavo no arredondamento de cada devolução.
 */
export function valorDevolvidoCentavos(item: {
  /** Líquido do item, de `liquidosDosItens()`. */
  liquidoCentavos: number
  /** O que ainda não foi devolvido da venda inteira: devoluções antigas podem ter passado 1 centavo em algum item. */
  disponivelCentavos: number
  quantidade: number; devolvendo: number
  jaDevolvida: number; jaDevolvidoCentavos: number
}): number {
  const acumulado = Math.round(Number((item.liquidoCentavos * (item.jaDevolvida + item.devolvendo) / item.quantidade).toFixed(6)))
  return Math.max(0, Math.min(acumulado - item.jaDevolvidoCentavos, item.disponivelCentavos))
}

const dinheiro = (centavos: number) => `R$ ${(centavos / 100).toFixed(2).replace('.', ',')}`

/** VD-58: o reembolso (na hora ou a prazo) não passa do que foi recebido da venda, descontados os reembolsos anteriores. */
export function validarReembolso(dados: { valorCentavos: number; recebidoCentavos: number; reembolsadoCentavos: number }): Resultado {
  const disponivel = Math.max(0, dados.recebidoCentavos - dados.reembolsadoCentavos)
  return dados.valorCentavos <= disponivel ? ok()
    : recusa('VD-58', `Só dá para devolver em dinheiro o que foi recebido: ${dinheiro(disponivel)}. Use o abatimento ou o crédito.`, { status: 409, detalhes: { disponivel: disponivel / 100 } })
}

/** VD-59: a empresa escolhe se devolve o dinheiro na hora; sem isso, valem crédito, abatimento e reembolso a prazo. */
export function validarPoliticaDeReembolso(dados: { aceita: boolean }): Resultado {
  return dados.aceita ? ok() : recusa('VD-59', 'Esta empresa não devolve o dinheiro na hora. Ofereça crédito ou troca.', { codigo: 'INVALID_STATE', status: 409 })
}

export type NotaDaVenda = {
  tipo: string; numero?: string | null; situacao: string
  /** Horas desde a autorização. */
  horas: number | null
  cancelamentoPendente?: boolean
}
/** Prazo para cancelar cada tipo de nota, em horas. NFS-e: quem decide é a prefeitura. */
export const PRAZO_CANCELAMENTO_HORAS: Record<string, number> = { nfce: 0.5, nfe: 24 }
const NOME_NOTA: Record<string, string> = { nfce: 'NFC-e', nfe: 'NF-e', nfse: 'NFS-e' }

/** VD-60: só se desfaz uma venda quando todas as notas ainda podem ser canceladas; senão, o caminho é a devolução. */
export function validarNotasCancelaveis(notas: NotaDaVenda[]): Resultado {
  for (const nota of notas) {
    const nome = `${NOME_NOTA[nota.tipo] ?? 'nota'}${nota.numero ? ` ${nota.numero}` : ''}`, detalhes = { tipo: nota.tipo, numero: nota.numero ?? null }
    if (nota.cancelamentoPendente) continue
    if (nota.situacao !== 'emitida') return recusa('VD-60', `A ${nome} ainda não foi autorizada. Consulte a nota e tente de novo depois da resposta.`, { codigo: 'INVOICE_PENDING', status: 409, detalhes })
    const prazo = PRAZO_CANCELAMENTO_HORAS[nota.tipo]
    if (prazo !== undefined && (nota.horas === null || nota.horas > prazo))
      return recusa('VD-60', `O prazo para cancelar a ${nome} (${prazo < 1 ? `${prazo * 60} minutos` : `${prazo} horas`}) já passou. Registre uma devolução.`, { codigo: 'INVOICE_DEADLINE', status: 409, detalhes })
  }
  return ok()
}

/** VD-61: a venda só é cancelada depois de todas as notas; enquanto falta alguma, ela continua valendo e pode ser retomada. */
export function validarNotasCanceladas(dados: { faltam: number }): Resultado {
  return dados.faltam === 0 ? ok() : recusa('VD-61', 'Ainda há nota sem o cancelamento confirmado. Continue o cancelamento quando a resposta chegar.', { codigo: 'INVOICE_PENDING', status: 409 })
}

/** VD-62: só se confirma o estorno de um pagamento que está pendente de estorno fora do Otto (cartão, Pix, banco). */
export function validarConfirmacaoDeEstorno(dados: { situacao: string | null }): Resultado {
  return dados.situacao === 'pendente' ? ok() : recusa('VD-62', 'Este pagamento não tem estorno pendente.', { codigo: 'INVALID_STATE', status: 409 })
}
