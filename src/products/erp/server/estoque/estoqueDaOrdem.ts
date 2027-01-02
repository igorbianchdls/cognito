// Peças da ordem de serviço no estoque (OS-05, OS-11 e OS-12 em regras/ordens-servico.md): reservadas na aprovação, baixadas na
// conclusão e devolvidas quando a venda da OS é confirmada, porque a partir daí quem baixa é a venda (VD-28), uma vez só.
import { runErpSystemEffects, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { estoqueEsperadoDaOS, recusaPecasDaConclusao, type PecaEmFalta } from '../../regras/ordens-servico'
import { validarQuantidadeSerie } from '../../regras/estoque'
import { exigirRegra } from '../core/exigirRegra'
import { applyStockMovement, chooseSaleLocations, linhasDeEstoque, lockStockBalance, stockLock } from './stockRepository'

type Ator = { tenantId: number; actorId: number }
type Reserva = { id: number; item: number; produto: number; local: number; quantidade: number; status: 'ativa' | 'atendida' }
type Linha = Awaited<ReturnType<typeof linhasDeEstoque>>[number]
const quatro = (valor: number) => Number(valor.toFixed(4))
const chave = (linha: { itemId: number; produtoId: number }) => `${linha.itemId}:${linha.produtoId}`

async function reservasDaOrdem(client: SQLClient, tenantId: number, orderId: number): Promise<Reserva[]> {
  const { rows } = await client.query(
    `SELECT id, ordem_servico_item_id, produto_id, local_estoque_id, quantidade, status FROM erp.reservas_estoque
     WHERE empresa_id = $1 AND ordem_servico_id = $2 AND status IN ('ativa', 'atendida') ORDER BY id FOR UPDATE`, [tenantId, orderId])
  return rows.map(row => ({ id: Number(row.id), item: Number(row.ordem_servico_item_id), produto: Number(row.produto_id), local: Number(row.local_estoque_id),
    quantidade: Number(row.quantidade), status: row.status as Reserva['status'] }))
}

async function mudarReservado(client: SQLClient, ator: Ator, produto: number, local: number, diferenca: number) {
  await lockStockBalance(client, ator.tenantId, produto, local, true)
  await client.query(`UPDATE erp.saldos_estoque SET quantidade_reservada = quantidade_reservada + $4, atualizado_em = now(), versao = versao + 1
    WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`, [ator.tenantId, produto, local, diferenca])
}

async function liberar(client: SQLClient, ator: Ator, reservas: Reserva[]) {
  for (const reserva of reservas.filter(item => item.status === 'ativa')) {
    await mudarReservado(client, ator, reserva.produto, reserva.local, -reserva.quantidade)
    await client.query(`UPDATE erp.reservas_estoque SET status = 'liberada', encerrada_em = now(), atualizado_por = $3 WHERE empresa_id = $1 AND id = $2`, [ator.tenantId, reserva.id, ator.actorId])
  }
}

async function gravarReserva(client: SQLClient, ator: Ator, orderId: number, linha: Linha, local: number, quantidade: number, status: Reserva['status']) {
  const { rows } = await client.query(
    `INSERT INTO erp.reservas_estoque (empresa_id, produto_id, local_estoque_id, ordem_servico_id, ordem_servico_item_id, quantidade, quantidade_atendida, status, encerrada_em, criado_por, atualizado_por)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 = 'atendida' THEN $6::numeric ELSE 0 END, $7, CASE WHEN $7 = 'atendida' THEN now() END, $8, $8) RETURNING id`,
    [ator.tenantId, linha.produtoId, local, orderId, linha.itemId, quantidade, status, ator.actorId])
  return Number(rows[0].id)
}

/** O disponível (físico − reservado − vencido) de cada produto nos locais de venda, com o padrão primeiro. */
async function disponiveis(client: SQLClient, tenantId: number, produtos: number[]) {
  const { rows } = await client.query(
    `SELECT s.produto_id, s.local_estoque_id, s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id) AS disponivel
     FROM erp.saldos_estoque s JOIN erp.locais_estoque l ON l.empresa_id = s.empresa_id AND l.id = s.local_estoque_id
     WHERE s.empresa_id = $1 AND s.produto_id = ANY($2::bigint[]) AND l.ativo AND l.permite_venda AND l.excluido_em IS NULL ORDER BY l.padrao DESC, l.id`, [tenantId, produtos])
  return rows.map(row => ({ produto: Number(row.produto_id), local: Number(row.local_estoque_id), disponivel: Number(row.disponivel) }))
}

/** Locais que atendem todas as linhas inteiras, ou o motivo de não haver. */
async function escolherLocais(client: SQLClient, ator: Ator, linhas: Linha[], preferido: number | null) {
  try {
    return { locais: await chooseSaleLocations(client, ator, null, linhas.map(linha => ({ ...linha, id: chave(linha) })), preferido), motivo: null }
  } catch (error) {
    if (!(error instanceof ErpDomainError)) throw error
    return { locais: null, motivo: error.message }
  }
}

/** Reserva o que houver: a falta de peça não impede aprovar nem iniciar, só fica avisada (a peça pode chegar durante o reparo). */
async function reservar(client: SQLClient, ator: Ator, orderId: number, linhas: Linha[], preferido: number | null): Promise<PecaEmFalta[]> {
  const { locais } = await escolherLocais(client, ator, linhas, preferido)
  const faltas: PecaEmFalta[] = []
  for (const linha of linhas) {
    let local = locais?.get(chave(linha)) ?? null, quantidade = linha.quantidade
    if (!local) {
      const saldos = (await disponiveis(client, ator.tenantId, [linha.produtoId])).filter(saldo => saldo.disponivel > 0)
      const melhor = saldos.find(saldo => saldo.disponivel >= linha.quantidade) ?? [...saldos].sort((a, b) => b.disponivel - a.disponivel)[0]
      local = melhor?.local ?? null
      quantidade = Math.min(linha.quantidade, melhor?.disponivel ?? 0)
    }
    if (local) {
      const { product } = await lockStockBalance(client, ator.tenantId, linha.produtoId, local)
      if (product.controla_serie) { exigirRegra(validarQuantidadeSerie({ produto: linha.produto, quantidade: linha.quantidade })); quantidade = Math.floor(quantidade) }
    }
    quantidade = quatro(quantidade)
    if (local && quantidade > 0) {
      await mudarReservado(client, ator, linha.produtoId, local, quantidade)
      await gravarReserva(client, ator, orderId, linha, local, quantidade, 'ativa')
    }
    if (quantidade < linha.quantidade) faltas.push({ produto_id: linha.produtoId, produto: linha.produto, quantidade: linha.quantidade, falta: quatro(linha.quantidade - quantidade) })
  }
  return faltas
}

/** Lotes dentro da validade que atendem a saída, o que vence antes primeiro (a mesma ordem da venda, ES-31). */
async function lotesDaSaida(client: SQLClient, tenantId: number, produto: number, local: number, quantidade: number) {
  const { rows } = await client.query(
    `SELECT lote, quantidade FROM erp.lotes_estoque WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3 AND quantidade > 0 AND (validade IS NULL OR validade >= erp.hoje())
     ORDER BY (lote = 'SEM LOTE'), validade NULLS LAST, id`, [tenantId, produto, local])
  const partes: Array<{ lote: string | null; quantidade: number }> = []
  let resta = quantidade
  for (const row of rows) {
    if (resta <= 0) break
    const parte = quatro(Math.min(Number(row.quantidade), resta))
    partes.push({ lote: String(row.lote), quantidade: parte }); resta = quatro(resta - parte)
  }
  return resta > 0 ? [...partes, { lote: null, quantidade: resta }] : partes
}

async function baixar(client: SQLClient, ator: Ator, order: { id: number; numero: string }, linhas: Linha[], locais: Map<string, number>) {
  for (const linha of linhas) {
    const local = locais.get(chave(linha))!
    const { product } = await lockStockBalance(client, ator.tenantId, linha.produtoId, local)
    if (product.controla_serie) exigirRegra(validarQuantidadeSerie({ produto: linha.produto, quantidade: linha.quantidade }))
    const reserva = await gravarReserva(client, ator, order.id, linha, local, linha.quantidade, 'atendida')
    const partes = product.controla_lote ? await lotesDaSaida(client, ator.tenantId, linha.produtoId, local, linha.quantidade) : [{ lote: null, quantidade: linha.quantidade }]
    for (const [indice, parte] of partes.entries())
      await applyStockMovement(client, { ...ator, produtoId: linha.produtoId, localEstoqueId: local, quantidade: -parte.quantidade, lote: parte.lote, tipo: 'saida', origemTipo: 'ordem_servico', origemId: order.id,
        historical: true, motivo: `Peça usada na ordem ${order.numero}`, chaveIdempotencia: `os:${order.id}:reserva:${reserva}:saida:${indice}` })
  }
}

/** O que a OS baixou volta ao mesmo local, pelo mesmo custo, com os lotes e os números de série que saíram. */
async function devolver(client: SQLClient, ator: Ator, order: { id: number; numero: string }, reservas: Reserva[], motivo: string) {
  const baixadas = reservas.filter(item => item.status === 'atendida')
  if (!baixadas.length) return
  const { rows } = await client.query(
    `SELECT m.id, m.produto_id, m.local_estoque_id, -m.quantidade AS quantidade, m.custo_unitario, p.controla_lote, p.controla_serie
     FROM erp.movimentacoes_estoque m JOIN erp.produtos p ON p.empresa_id = m.empresa_id AND p.id = m.produto_id
     WHERE m.empresa_id = $1 AND m.origem_tipo = 'ordem_servico' AND m.origem_id = $2 AND m.quantidade < 0
       AND NOT EXISTS (SELECT 1 FROM erp.movimentacoes_estoque e WHERE e.empresa_id = m.empresa_id AND e.chave_idempotencia = 'os:movimento:' || m.id || ':estorno:0') ORDER BY m.id`, [ator.tenantId, order.id])
  for (const movimento of rows) {
    const total = Number(movimento.quantidade)
    const lotes = movimento.controla_lote ? (await client.query(
      `SELECT l.lote, max(l.validade)::text AS validade, -sum(m.quantidade) AS quantidade FROM erp.lotes_movimentos m JOIN erp.lotes_estoque l ON l.empresa_id = m.empresa_id AND l.id = m.lote_id
       WHERE m.empresa_id = $1 AND m.movimentacao_id = $2 GROUP BY l.lote HAVING sum(m.quantidade) < 0 ORDER BY min(m.id)`, [ator.tenantId, movimento.id])).rows : []
    const series = movimento.controla_serie ? (await client.query(
      `SELECT numero FROM erp.numeros_serie WHERE empresa_id = $1 AND produto_id = $2 AND saida_movimentacao_id = $3 AND status = 'baixado' ORDER BY entrada_em, id`, [ator.tenantId, movimento.produto_id, movimento.id])).rows.map(row => String(row.numero)) : []
    const partes: Array<{ lote: string | null; validade: string | null; quantidade: number }> = lotes.map(row => ({ lote: String(row.lote), validade: row.validade ? String(row.validade) : null, quantidade: Number(row.quantidade) }))
    const resta = quatro(total - partes.reduce((soma, parte) => soma + parte.quantidade, 0))
    if (resta > 0) partes.push({ lote: null, validade: null, quantidade: resta })
    for (const [indice, parte] of partes.entries())
      await applyStockMovement(client, { ...ator, produtoId: Number(movimento.produto_id), localEstoqueId: Number(movimento.local_estoque_id), quantidade: parte.quantidade, custoUnitario: Number(movimento.custo_unitario),
        lote: parte.lote, validade: parte.validade, series: series.splice(0, Math.floor(parte.quantidade)), tipo: 'estorno', origemTipo: 'ordem_servico', origemId: order.id, historical: true, motivo,
        chaveIdempotencia: `os:movimento:${movimento.id}:estorno:${indice}` })
  }
  await client.query(`UPDATE erp.reservas_estoque SET status = 'cancelada', encerrada_em = now(), atualizado_por = $3 WHERE empresa_id = $1 AND id = ANY($2::bigint[])`, [ator.tenantId, baixadas.map(item => item.id), ator.actorId])
}

/**
 * Leva o estoque da OS ao que a situação dela pede (OS-05). Repetir não muda nada. Devolve as peças que faltaram.
 * `semRecusar`: usado quando a venda da OS é cancelada; se as peças não puderem sair de novo, a OS fica sem baixa e o cancelamento segue.
 */
export async function ajustarEstoqueDaOrdem(client: SQLClient, input: Ator & { orderId: number; semRecusar?: boolean }): Promise<PecaEmFalta[]> {
  const ator = { tenantId: input.tenantId, actorId: input.actorId }
  return runErpSystemEffects(client, 'erp.vendas.gerenciar', async () => {
    await stockLock(client, ator.tenantId)
    const row = (await client.query(
      `SELECT o.id, o.numero, o.status, EXISTS (SELECT 1 FROM erp.vendas v WHERE v.empresa_id = o.empresa_id AND v.id IN (o.venda_id, o.venda_produtos_id) AND v.status IN ('confirmada', 'faturada') AND v.excluido_em IS NULL) AS faturada
       FROM erp.ordens_servico o WHERE o.empresa_id = $1 AND o.id = $2 AND o.excluido_em IS NULL`, [ator.tenantId, input.orderId])).rows[0]
    if (!row) return []
    const order = { id: Number(row.id), numero: String(row.numero) }
    const esperado = estoqueEsperadoDaOS({ situacao: String(row.status), vendaConfirmada: row.faturada === true })
    const reservas = await reservasDaOrdem(client, ator.tenantId, order.id)
    const preferido = reservas[0]?.local ?? null
    if (esperado !== 'baixado') await devolver(client, ator, order, reservas, row.faturada ? `Peças da ordem ${order.numero} passam a sair pela venda` : `Ordem ${order.numero}`)
    if (esperado === 'nada') { await liberar(client, ator, reservas); return [] }
    if (esperado === 'baixado' && reservas.some(item => item.status === 'atendida')) return []
    const origem = { tipo: 'ordem_servico', id: order.id } as const
    if (esperado === 'reservado') {
      const ativas = new Map(reservas.filter(item => item.status === 'ativa').map(item => [`${item.item}:${item.produto}`, item.quantidade]))
      const pedidas = await linhasDeEstoque(client, ator, origem, null)
      if (ativas.size === pedidas.length && pedidas.every(linha => (ativas.get(chave(linha)) ?? 0) >= linha.quantidade)) return []
    }
    await liberar(client, ator, reservas)
    const linhas = await linhasDeEstoque(client, ator, origem, null)
    if (!linhas.length) return []
    if (esperado === 'reservado') return reservar(client, ator, order.id, linhas, preferido)
    const { locais, motivo } = await escolherLocais(client, ator, linhas, preferido)
    if (!locais) {
      if (input.semRecusar) return linhas.map(linha => ({ produto_id: linha.produtoId, produto: linha.produto, quantidade: linha.quantidade, falta: linha.quantidade }))
      exigirRegra(recusaPecasDaConclusao(motivo!))
    }
    await baixar(client, ator, order, linhas, locais!)
    return []
  })
}

/** Ordens que geraram esta venda. */
export async function ordensDaVenda(client: SQLClient, tenantId: number, saleId: number) {
  return (await client.query('SELECT id FROM erp.ordens_servico WHERE empresa_id = $1 AND (venda_id = $2 OR venda_produtos_id = $2) AND excluido_em IS NULL ORDER BY id', [tenantId, saleId])).rows.map(row => Number(row.id))
}

/** A venda vai ser confirmada: as peças das ordens dela voltam ao saldo para a venda baixar. Diz se já tinham saído e de que local. */
export async function passarEstoqueParaVenda(client: SQLClient, input: Ator & { saleId: number }) {
  const ordens = await ordensDaVenda(client, input.tenantId, input.saleId)
  let baixadas = false, local: number | null = null
  for (const orderId of ordens) {
    const reservas = await reservasDaOrdem(client, input.tenantId, orderId)
    baixadas ||= reservas.some(item => item.status === 'atendida')
    local ??= reservas[0]?.local ?? null
    await ajustarEstoqueDaOrdem(client, { tenantId: input.tenantId, actorId: input.actorId, orderId })
  }
  return { baixadas, local }
}

/** VD-27: o que a própria OS já separou ou usou não falta para a venda dela. */
export async function separadoPelasOrdens(client: SQLClient, tenantId: number, orderIds: number[]) {
  if (!orderIds.length) return new Map<number, number>()
  const { rows } = await client.query(`SELECT produto_id, sum(quantidade) AS quantidade FROM erp.reservas_estoque WHERE empresa_id = $1 AND ordem_servico_id = ANY($2::bigint[]) AND status IN ('ativa', 'atendida') GROUP BY produto_id`, [tenantId, orderIds])
  return new Map(rows.map(row => [Number(row.produto_id), Number(row.quantidade)]))
}
