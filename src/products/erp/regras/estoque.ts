// Regras de estoque (catálogo: estoque.md). Funções puras.
import { ok, recusa, type Resultado } from './resultado'

/** ES-04: movimentos, contagens e transferências de estoque usam sempre o dia atual da empresa (GE-01). */
export function validarDataMovimento(dados: { data: string | null | undefined; hoje: string; operacao?: 'movimento' | 'contagem' | 'transferencia' }): Resultado {
  if (dados.data === dados.hoje) return ok()
  const mensagem = dados.operacao === 'contagem' ? 'A contagem deve ser registrada no dia atual.'
    : dados.operacao === 'transferencia' ? 'A transferência deve ser registrada no dia atual.'
      : 'Movimentos de estoque devem usar o dia atual. A data histórica do documento permanece no documento de origem.'
  return recusa('ES-04', mensagem, { codigo: 'STOCK_DATE_INVALID' })
}

/**
 * ES-03: uma saída não deixa o físico abaixo do reservado (o disponível nunca fica negativo), salvo produto que permite estoque negativo.
 * Entrada nunca é recusada: se o saldo já estava negativo (permissão desligada depois), ela só melhora o saldo.
 */
export function validarSaidaEstoque(dados: { produto: string; fisicoAtual: number; fisicoDepois: number; reservado: number; permiteNegativo?: boolean }): Resultado {
  if (dados.permiteNegativo || dados.fisicoDepois >= dados.fisicoAtual || dados.fisicoDepois >= dados.reservado) return ok()
  const disponivel = Number((dados.fisicoAtual - dados.reservado).toFixed(4))
  return recusa('ES-03', `Saldo insuficiente para ${dados.produto}. Disponível para saída: ${disponivel}. Saldo físico: ${dados.fisicoAtual}; reservado: ${dados.reservado}.`, { codigo: 'STOCK_OPERATION_INVALID' })
}

/** ES-31: o aviso de que parte do saldo está vencida; sem ele, a pessoa vê o físico e não entende a recusa. */
const avisoVencido = (vencido = 0) => vencido > 0 ? ` Há ${Number(vencido.toFixed(4))} unidade(s) vencida(s), que não podem ser vendidas.` : ''

/** ES-10: confirmar venda só reserva o disponível (físico − reservado − vencido), salvo produto que permite estoque negativo. */
export function validarReservaEstoque(dados: { produto: string; disponivel: number; vencido?: number; quantidade: number; permiteNegativo?: boolean }): Resultado {
  return dados.permiteNegativo || dados.disponivel >= dados.quantidade ? ok()
    : recusa('ES-10', `Estoque disponível insuficiente para ${dados.produto}. Disponível: ${Math.max(dados.disponivel, 0)}.${avisoVencido(dados.vencido)}`, { codigo: 'STOCK_OPERATION_INVALID' })
}

export type LinhaReserva = { id: string; produtoId: number; produto: string; quantidade: number; permiteNegativo: boolean }
export type LocalVenda = { id: number; nome: string; disponivel: Record<number, number>; vencido?: Record<number, number> }

/** Distribui linhas inteiras de um produto entre os locais, da maior para a menor; null quando nenhuma combinação cabe. */
function combinarLocais(linhas: LinhaReserva[], locais: LocalVenda[], produtoId: number): Map<string, number> | null {
  const inteiro = (valor: number) => Math.round(valor * 10000)
  const ordem = [...linhas].sort((a, b) => b.quantidade - a.quantidade), resta = locais.map(local => Math.max(inteiro(local.disponivel[produtoId] ?? 0), 0))
  const escolha: number[] = [], semSaida = new Set<string>()
  let tentativas = 0
  const encaixar = (indice: number): boolean => {
    if (indice === ordem.length) return true
    const situacao = `${indice}|${[...resta].sort((a, b) => a - b).join(',')}`
    if (semSaida.has(situacao) || ++tentativas > 20000) return false
    const quantidade = inteiro(ordem[indice].quantidade), vistos = new Set<number>()
    for (let i = 0; i < resta.length; i++) {
      if (resta[i] < quantidade || vistos.has(resta[i])) continue
      vistos.add(resta[i]); resta[i] -= quantidade; escolha[indice] = i
      if (encaixar(indice + 1)) return true
      resta[i] += quantidade
    }
    semSaida.add(situacao)
    return false
  }
  return encaixar(0) ? new Map(ordem.map((linha, i) => [linha.id, locais[escolha[i]].id])) : null
}

/**
 * ES-13: de que local sai cada linha da venda. `locais` vem na ordem de preferência (o padrão primeiro); com o local
 * escolhido na venda, vem só ele.
 * 1. O primeiro local que atende a venda inteira. 2. Senão, cada linha sai inteira do primeiro local que a atende.
 *    Se a escolha direta não fecha, procura outra combinação das linhas do mesmo produto (4 e 3 atendem 3, 2 e 2).
 * Uma linha nunca é dividida sozinha entre locais: a recusa diz quanto há em cada um.
 */
export function escolherLocaisDaVenda(dados: { linhas: LinhaReserva[]; locais: LocalVenda[] }): { resultado: Resultado; locais: Map<string, number> } {
  const quatro = (valor: number) => Number(valor.toFixed(4))
  const { linhas, locais } = dados
  const escolhidos = new Map<string, number>()
  const pedido = new Map<number, number>()
  for (const linha of linhas) pedido.set(linha.produtoId, quatro((pedido.get(linha.produtoId) ?? 0) + linha.quantidade))
  const unico = locais.find(local => [...pedido].every(([produto, quantidade]) => (local.disponivel[produto] ?? 0) >= quantidade))
  if (unico) {
    for (const linha of linhas) escolhidos.set(linha.id, unico.id)
    return { resultado: ok(), locais: escolhidos }
  }
  const resta = new Map(locais.map(local => [local.id, { ...local.disponivel }]))
  // As maiores primeiro: uma linha pequena não ocupa o único local em que a grande cabe.
  const combinados = new Set<number>(), semCombinacao = new Set<number>()
  for (const linha of [...linhas].sort((a, b) => b.quantidade - a.quantidade)) {
    if (combinados.has(linha.produtoId)) continue
    const local = locais.find(item => (resta.get(item.id)![linha.produtoId] ?? 0) >= linha.quantidade)
    if (!local) {
      const combinacao = semCombinacao.has(linha.produtoId) ? null : combinarLocais(linhas.filter(item => item.produtoId === linha.produtoId), locais, linha.produtoId)
      if (combinacao) { for (const [id, destino] of combinacao) escolhidos.set(id, destino); combinados.add(linha.produtoId); continue }
      semCombinacao.add(linha.produtoId)
      // Sem combinação que caiba, o produto que aceita negativo fica devendo no local preferido.
      if (linha.permiteNegativo && locais[0]) {
        escolhidos.set(linha.id, locais[0].id)
        const saldo = resta.get(locais[0].id)!
        saldo[linha.produtoId] = quatro((saldo[linha.produtoId] ?? 0) - linha.quantidade)
        continue
      }
      const comSaldo = locais.filter(item => (item.disponivel[linha.produtoId] ?? 0) > 0)
      const total = quatro(comSaldo.reduce((soma, item) => soma + item.disponivel[linha.produtoId], 0))
      const vencido = quatro(locais.reduce((soma, item) => soma + (item.vencido?.[linha.produtoId] ?? 0), 0))
      if (comSaldo.length < 2) return { resultado: validarReservaEstoque({ produto: linha.produto, disponivel: total, vencido, quantidade: Infinity }), locais: escolhidos }
      const porLocal = comSaldo.map(item => `${item.nome}: ${quatro(item.disponivel[linha.produtoId])}`).join('; ')
      const falta = total < pedido.get(linha.produtoId)!
      return { resultado: recusa('ES-13', `Estoque disponível insuficiente para ${linha.produto}${falta ? '' : ' em um único local'}. Disponível: ${total} (${porLocal}).${falta ? '' : ' Transfira entre os locais ou separe o item em linhas que caibam em cada local.'}${avisoVencido(vencido)}`, { codigo: 'STOCK_OPERATION_INVALID' }), locais: escolhidos }
    }
    escolhidos.set(linha.id, local.id)
    resta.get(local.id)![linha.produtoId] = quatro((resta.get(local.id)![linha.produtoId] ?? 0) - linha.quantidade)
  }
  return { resultado: ok(), locais: escolhidos }
}

/** ES-25: lote, validade e número de série só valem para produto com esse controle ligado; senão o dado se perderia sem aviso. */
export function validarRastreio(dados: { produto: string; controlaLote: boolean; controlaSerie: boolean; lote?: string | null; validade?: string | null; series?: string[] | null }): Resultado {
  if ((dados.lote?.trim() || dados.validade) && !dados.controlaLote)
    return recusa('ES-25', `O produto ${dados.produto} não controla lote e validade. Ligue o controle no cadastro do produto ou registre sem lote.`, { codigo: 'STOCK_TRACKING_DISABLED' })
  if (dados.series?.length && !dados.controlaSerie)
    return recusa('ES-25', `O produto ${dados.produto} não controla número de série. Ligue o controle no cadastro do produto ou registre sem os números.`, { codigo: 'STOCK_TRACKING_DISABLED' })
  if (dados.validade && !dados.lote?.trim())
    return recusa('ES-25', `Informe o lote de ${dados.produto} para guardar a validade.`, { codigo: 'STOCK_OPERATION_INVALID' })
  return ok()
}

/** ES-28: produto com número de série só tem unidades inteiras, e cada número aparece uma vez. `quantidade` é a da venda ou o saldo depois do movimento. */
export function validarQuantidadeSerie(dados: { produto: string; quantidade: number; series?: string[] | null }): Resultado {
  if (!Number.isInteger(dados.quantidade))
    return recusa('ES-28', `${dados.produto} controla número de série. Use quantidades inteiras.`, { codigo: 'STOCK_OPERATION_INVALID' })
  const numeros = (dados.series ?? []).map(numero => numero.trim())
  const repetido = numeros.find((numero, i) => numeros.indexOf(numero) !== i)
  return repetido === undefined ? ok() : recusa('ES-28', `O número de série ${repetido} foi informado mais de uma vez.`, { codigo: 'STOCK_OPERATION_INVALID' })
}

/**
 * ES-06: custo médio depois de um movimento (custo médio ponderado móvel).
 * - Saída: o custo médio não muda (a saída sai pelo custo médio atual).
 * - Entrada (ou estorno de entrada) com saldo positivo: média ponderada do que havia com o que entrou.
 * - Entrada sobre saldo zerado ou negativo: as unidades vendidas antes da entrada já saíram pelo custo da época;
 *   o que sobra no estoque é só o que acabou de entrar, então o custo médio passa a ser o custo da entrada.
 *   (A média ponderada sobre quantidade negativa distorcia o custo: −10 a R$ 5 + 15 a R$ 8 dava R$ 14.)
 * - Saldo final zero: custo médio zero. Saldo que continua negativo depois da entrada: mantém o custo atual.
 */
export function custoMedioApos(dados: { quantidadeAtual: number; custoMedioAtual: number; quantidadeMovimento: number; custoEntrada: number; estornoEntrada?: boolean }): number {
  const { quantidadeAtual, custoMedioAtual, quantidadeMovimento, custoEntrada } = dados
  const quantidadeDepois = Number((quantidadeAtual + quantidadeMovimento).toFixed(4))
  if (quantidadeDepois === 0) return 0
  const somaValor = (quantidadeMovimento > 0 || dados.estornoEntrada) && quantidadeDepois > 0
  if (!somaValor) return custoMedioAtual
  if (quantidadeMovimento > 0 && !dados.estornoEntrada && quantidadeAtual <= 0) return Number(custoEntrada.toFixed(6))
  return Number((((quantidadeAtual * custoMedioAtual) + (quantidadeMovimento * custoEntrada)) / quantidadeDepois).toFixed(6))
}

/**
 * ES-06: por quanto sai o que é devolvido (ou estornado) de um recebimento. Vale o custo daquele recebimento. Se o custo médio caiu
 * tanto que isso deixaria o resto do estoque com valor negativo, a saída usa o custo médio atual, e o que fica mantém o custo.
 */
export function custoDoEstorno(dados: { quantidadeAtual: number; custoMedioAtual: number; quantidade: number; custoRecebido: number }): number {
  const fica = Number((dados.quantidadeAtual - dados.quantidade).toFixed(4))
  const valorQueFica = dados.quantidadeAtual * dados.custoMedioAtual - dados.quantidade * dados.custoRecebido
  return fica > 0 && valorQueFica < -0.00001 ? dados.custoMedioAtual : dados.custoRecebido
}

/**
 * ES-21: a diferença da contagem é contra o saldo que o sistema tinha na hora em que o produto foi contado. Numa contagem salva
 * para depois, o que foi vendido ou recebido desde então continua valendo e não entra na diferença.
 */
export function diferencaDaContagem(dados: { produto: string; contado: number; sistemaNaContagem: number; sistemaAgora: number }): { diferenca: number; resultado: Resultado } {
  const diferenca = Number((dados.contado - dados.sistemaNaContagem).toFixed(4))
  const final = Number((dados.sistemaAgora + diferenca).toFixed(4))
  return { diferenca, resultado: diferenca < 0 && final < 0 && dados.sistemaNaContagem !== dados.sistemaAgora
    ? recusa('ES-21', `O saldo de ${dados.produto} mudou muito desde a contagem salva. Conte este produto de novo.`, { codigo: 'STOCK_COUNT_CONFLICT' }) : ok() }
}

/**
 * ES-32: kit com saldo próprio (comprado ou montado pronto) sai pronto quando um local atende a linha inteira; senão a linha sai
 * pelos componentes. A linha não mistura os dois. `saldos` traz o disponível do kit em cada local de venda, na ordem de preferência.
 */
export function escolherKitsProntos(dados: { linhas: { id: number; produtoId: number; quantidade: number }[]; saldos: { produtoId: number; disponivel: number }[] }): number[] {
  const saldos = dados.saldos.map(saldo => ({ ...saldo }))
  const prontas: number[] = []
  for (const linha of [...dados.linhas].sort((a, b) => b.quantidade - a.quantidade)) {
    const saldo = saldos.find(item => item.produtoId === linha.produtoId && item.disponivel >= linha.quantidade)
    if (!saldo) continue
    saldo.disponivel = Number((saldo.disponivel - linha.quantidade).toFixed(4))
    prontas.push(linha.id)
  }
  return prontas
}
