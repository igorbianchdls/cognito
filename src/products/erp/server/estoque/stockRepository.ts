import type { OperationFilterOptions, OperationKpiOptions } from '../core/operationPagination'
import { validarEntrega } from '../../regras/vendas'
import { fatorCustoCompra } from '../../regras/compras'
import { exigirRegra } from '../core/exigirRegra'
import { validarDataMovimento, validarReservaEstoque, validarSaidaEstoque, custoMedioApos, custoDoEstorno, diferencaDaContagem, escolherLocaisDaVenda, escolherKitsProntos, validarRastreio, validarQuantidadeSerie, type LinhaReserva } from '../../regras/estoque'
import { runQuery, runErpSystemEffects, withTransaction, type SQLClient } from '@/lib/postgres'
import type { ErpOperationListInput, ErpOperationPage } from '@/products/erp/server/core/operationsRepository'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { createHash } from 'node:crypto'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { readOperationPage } from '../core/operationPagination'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { nextDocumentNumber } from '@/products/erp/server/core/documentNumbers'

const businessDay = () => erpToday()

function fingerprint(value: unknown): string {
  function canonical(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(canonical)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canonical(x)]))
    return v
  }
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}

/**
 * ES-08: ordem única das travas do estoque. Os gatilhos do banco pegam a trava da empresa (erp.travar_evolucao: período
 * 172942 e evolução 172943) ao gravar venda, compra, título ou pagamento. Ela vem sempre antes da trava do estoque: na
 * ordem inversa, duas operações simultâneas esperavam uma pela outra e o banco derrubava uma (deadlock).
 * Se um fechamento de período segura a primeira, quem recusa (com a mensagem certa) é o próprio gatilho.
 */
export async function stockLock(client: Pick<SQLClient, 'query'>, tenantId: number) {
  // Uma ida só ao banco: isto roda várias vezes por item, e o Postgres avalia a lista do SELECT da esquerda para a direita.
  await client.query(
    `SELECT pg_try_advisory_xact_lock_shared(172942, hashint8($1::bigint)), pg_advisory_xact_lock(172943, hashint8($1::bigint)),
       pg_advisory_xact_lock($1::bigint::int, hashtext('erp-stock-ledger'))`, [tenantId])
}

function assertSameRequest(stored: unknown, hash: string) {
  if (stored !== hash) throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta identificação já foi usada com outro conteúdo.', 409)
}

type ActorInput = { tenantId: number; actorId: number }
type StockItemInput = {
  produtoId: number
  quantidade: number
  custoUnitario?: number
  vendaItemId?: number | null
  compraItemId?: number | null
  lote?: string | null
  validade?: string | null
  series?: string[] | null
}
/** Números de série informados como lista ou texto (um por linha ou separados por vírgula). */
export function stockSerials(value: unknown): string[] | null {
  const list = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(/[\n,;]+/) : []
  const clean = list.map(item => item.trim()).filter(Boolean)
  if (clean.some(item => item.length > 80)) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Número de série com mais de 80 caracteres.')
  return clean.length ? clean : null
}

function requiredId(value: unknown, label: string) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new ErpDomainError('STOCK_OPERATION_INVALID', `${label} inválido.`)
  return parsed
}

function decimal(value: unknown, label: string, allowZero = false) {
  if (value === null || value === undefined || String(value).trim() === '') throw new ErpDomainError('VALIDATION_ERROR', `${label} obrigatório.`, 422)
  const parsed = Number(String(value ?? '').replace(',', '.'))
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) throw new ErpDomainError('STOCK_OPERATION_INVALID', `${label}: valor inválido.`)
  if (parsed >= 1e12) throw new ErpDomainError('STOCK_OPERATION_INVALID', `${label} excede o limite.`)
  return Number(parsed.toFixed(6))
}

function quantity(value: unknown, label: string, allowZero = false) {
  const result = Number(decimal(value, label, allowZero).toFixed(4))
  if (!allowZero && result === 0) throw new ErpDomainError('VALIDATION_ERROR', `${label} deve ser pelo menos 0,0001.`, 422)
  return result
}

export async function readStockCountSnapshot(tenantId: number, localId: number, productIds: number[]) {
  requiredId(localId, 'Local')
  if (!productIds.length || productIds.length > 200 || productIds.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(productIds).size !== productIds.length) {
    throw new ErpDomainError('VALIDATION_ERROR', 'Selecione entre 1 e 200 produtos diferentes.', 422)
  }
  const result = await runQuery(
    `SELECT p.id::text AS produto_id, p.nome AS produto, coalesce(nullif(trim(p.unidade_medida), ''), 'UN') AS unidade,
       coalesce(s.quantidade_fisica,0) AS quantidade_sistema,
       coalesce(s.quantidade_reservada,0) AS quantidade_reservada
     FROM erp.produtos p
     JOIN erp.locais_estoque l ON l.empresa_id=p.empresa_id AND l.id=$2 AND l.ativo AND l.excluido_em IS NULL
     LEFT JOIN erp.saldos_estoque s ON s.empresa_id=p.empresa_id AND s.produto_id=p.id AND s.local_estoque_id=l.id
     WHERE p.empresa_id=$1 AND p.id=ANY($3::bigint[]) AND p.ativo AND p.excluido_em IS NULL AND p.controla_estoque
     ORDER BY p.nome,p.id`, [tenantId, localId, productIds],
  )
  if (result.length !== productIds.length) throw new ErpDomainError('VALIDATION_ERROR', 'Confira os produtos e o local. A contagem aceita produtos ativos que controlam estoque.', 422)
  return result
}

/** Contagem salva para depois: local, motivo e produtos com o que já foi contado e o saldo do sistema naquela hora (ES-21). */
export async function readInventoryDraft(tenantId: number, inventoryId: number) {
  requiredId(inventoryId, 'Inventário')
  const header = await runQuery<{ id: string; status: string; local_estoque_id: string; data: string; motivo: string | null }>(
    `SELECT id::text, status, local_estoque_id::text, data_inventario::text AS data, metadata->>'motivo' AS motivo
     FROM erp.inventarios WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL`, [tenantId, inventoryId])
  if (!header[0]) throw new ErpDomainError('NOT_FOUND', 'Inventário não encontrado.', 404)
  if (header[0].status !== 'em_contagem') throw new ErpDomainError('INVALID_STATE', 'Este inventário já foi concluído.', 409)
  const itens = await runQuery(
    `SELECT i.produto_id::text, p.nome, i.quantidade_contada, i.quantidade_sistema FROM erp.inventarios_itens i
     JOIN erp.produtos p ON p.empresa_id = i.empresa_id AND p.id = i.produto_id
     WHERE i.empresa_id = $1 AND i.inventario_id = $2 ORDER BY i.id`, [tenantId, inventoryId])
  return { ...header[0], itens }
}

function optionalText(value: unknown) {
  const normalized = String(value ?? '').trim()
  return normalized || null
}

function dateText(value: unknown) {
  const normalized = optionalText(value)
  if (!normalized) return businessDay()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || new Date(`${normalized}T12:00:00Z`).toISOString().slice(0, 10) !== normalized) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Data inválida.')
  return normalized
}

async function ensureDefaultStockLocation(client: Pick<SQLClient, 'query'>, input: ActorInput) {
  await stockLock(client, input.tenantId)
  const existing = await client.query(
    `SELECT id FROM erp.locais_estoque
     WHERE empresa_id = $1 AND padrao AND ativo AND excluido_em IS NULL LIMIT 1`,
    [input.tenantId],
  )
  if (existing.rows[0]) return Number(existing.rows[0].id)

  const created = await client.query(
    `INSERT INTO erp.locais_estoque
       (empresa_id, nome, codigo, descricao, padrao, criado_por, atualizado_por)
     VALUES ($1, 'Estoque principal', 'PRINCIPAL', 'Local padrao criado pelo ERP', true, $2, $2)
     RETURNING id`,
    [input.tenantId, input.actorId],
  )
  return Number(created.rows[0].id)
}

export async function resolveStockLocation(
  client: Pick<SQLClient, 'query'>,
  input: ActorInput & { localEstoqueId?: number | null; use?: 'venda' | 'compra'; aceitaDesativado?: boolean },
) {
  const localId = input.localEstoqueId || await ensureDefaultStockLocation(client, input)
  const result = await client.query(
    `SELECT id, permite_venda, permite_compra FROM erp.locais_estoque
     WHERE empresa_id = $1 AND id = $2 AND (ativo OR $3) AND excluido_em IS NULL`,
    [input.tenantId, localId, input.aceitaDesativado === true],
  )
  if (!result.rows[0]) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Local de estoque não encontrado ou inativo.')
  if (input.use && !result.rows[0][`permite_${input.use}`]) throw new ErpDomainError('STOCK_OPERATION_INVALID', `Este local não permite operações de ${input.use}.`)
  return Number(result.rows[0].id)
}

export async function lockStockBalance(
  client: Pick<SQLClient, 'query'>,
  tenantId: number,
  produtoId: number,
  localEstoqueId: number,
  historical = false,
) {
  await stockLock(client, tenantId)
  const productResult = await client.query(
    `SELECT id, nome, controla_estoque, permite_estoque_negativo, controla_lote, controla_serie
     FROM erp.produtos
     WHERE empresa_id = $1 AND id = $2 AND ($3 OR (ativo AND excluido_em IS NULL))`,
    [tenantId, produtoId, historical],
  )
  const product = productResult.rows[0]
  if (!product) throw new ErpDomainError('STOCK_OPERATION_INVALID', `Produto ${produtoId} não encontrado ou inativo.`)
  if (!historical && !product.controla_estoque) throw new ErpDomainError('STOCK_OPERATION_INVALID', `O produto ${String(product.nome)} não controla estoque.`)

  await client.query(
    `INSERT INTO erp.saldos_estoque (empresa_id, produto_id, local_estoque_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (empresa_id, produto_id, local_estoque_id) DO NOTHING`,
    [tenantId, produtoId, localEstoqueId],
  )
  const balanceResult = await client.query(
    `SELECT *, erp.quantidade_vencida(empresa_id, produto_id, local_estoque_id) AS quantidade_vencida FROM erp.saldos_estoque
     WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3
     FOR UPDATE`,
    [tenantId, produtoId, localEstoqueId],
  )
  return { product, balance: balanceResult.rows[0] }
}

/** ES-06: sem saldo não há custo médio; vale o último custo conhecido do produto (neste local primeiro) ou o do cadastro. */
async function lastKnownCost(client: Pick<SQLClient, 'query'>, tenantId: number, produtoId: number, localEstoqueId: number) {
  const { rows } = await client.query(
    `SELECT coalesce((SELECT m.custo_unitario FROM erp.movimentacoes_estoque m WHERE m.empresa_id = $1 AND m.produto_id = $2 AND m.custo_unitario > 0
         ORDER BY (m.local_estoque_id = $3) DESC, m.id DESC LIMIT 1), p.custo, 0) AS custo
     FROM erp.produtos p WHERE p.empresa_id = $1 AND p.id = $2`, [tenantId, produtoId, localEstoqueId])
  return Number(rows[0]?.custo || 0)
}

export async function applyStockMovement(
  client: Pick<SQLClient, 'query'>,
  input: ActorInput & {
    produtoId: number
    localEstoqueId: number
    quantidade: number
    custoUnitario?: number
    tipo: string
    origemTipo: string
    origemId?: number | null
    documentoEstoqueId?: number | null
    chaveIdempotencia: string
    dataOperacional?: string
    historical?: boolean
    reverseReceipt?: boolean
    motivo?: string | null
    /** Produtos com lote: lote e validade da entrada (ou o lote preferido na saída). */
    lote?: string | null
    validade?: string | null
    /** Produtos com número de série: os números das unidades que entram ou saem. */
    series?: string[] | null
  },
) {
  if (!input.chaveIdempotencia?.trim()) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Identificação da operação obrigatória.')
  if (!Number.isFinite(input.quantidade) || input.quantidade === 0 || Math.abs(input.quantidade) >= 1e12) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Quantidade inválida.')
  if (input.custoUnitario !== undefined && (!Number.isFinite(input.custoUnitario) || input.custoUnitario < 0 || input.custoUnitario >= 1e12)) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Custo inválido.')
  await stockLock(client, input.tenantId)
  const requestHash = fingerprint({ produto: input.produtoId, local: input.localEstoqueId, quantidade: input.quantidade, custo: input.custoUnitario, tipo: input.tipo, origem: input.origemTipo, origemId: input.origemId || null, documento: input.documentoEstoqueId || null, data: input.dataOperacional, reverseReceipt: input.reverseReceipt || false })
  const duplicate = await client.query(
    `SELECT id, request_hash FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND chave_idempotencia = $2`,
    [input.tenantId, input.chaveIdempotencia],
  )
  if (duplicate.rows[0]) { assertSameRequest(duplicate.rows[0].request_hash, requestHash); return { id: duplicate.rows[0].id } }
  const operationDate = dateText(input.dataOperacional)
  exigirRegra(validarDataMovimento({ data: operationDate, hoje: businessDay() }))
  await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'estoque', date: operationDate })

  const { product, balance } = await lockStockBalance(
    client,
    input.tenantId,
    input.produtoId,
    input.localEstoqueId,
    input.historical,
  )
  exigirRegra(validarRastreio({ produto: String(product.nome), controlaLote: Boolean(product.controla_lote), controlaSerie: Boolean(product.controla_serie),
    lote: input.lote, validade: input.validade, series: input.series }))
  const currentQuantity = Number(balance.quantidade_fisica || 0)
  const currentAverage = Number(balance.custo_medio || 0) || (currentQuantity <= 0 && (input.quantidade < 0 || input.custoUnitario === undefined)
    ? await lastKnownCost(client, input.tenantId, input.produtoId, input.localEstoqueId) : 0)
  const movementQuantity = Number(input.quantidade.toFixed(4))
  if (!movementQuantity) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Quantidade abaixo da precisão de estoque.')
  const nextQuantity = Number((currentQuantity + movementQuantity).toFixed(4))
  exigirRegra(validarSaidaEstoque({ produto: String(product.nome), fisicoAtual: currentQuantity, fisicoDepois: nextQuantity,
    reservado: Number(balance.quantidade_reservada || 0), permiteNegativo: Boolean(product.permite_estoque_negativo) }))

  if (product.controla_serie && !input.historical) exigirRegra(validarQuantidadeSerie({ produto: String(product.nome), quantidade: nextQuantity, series: input.series }))

  const inputCost = input.reverseReceipt ? custoDoEstorno({ quantidadeAtual: currentQuantity, custoMedioAtual: currentAverage, quantidade: -movementQuantity, custoRecebido: Number(input.custoUnitario ?? currentAverage) })
    : movementQuantity < 0 ? currentAverage : Number(input.custoUnitario ?? currentAverage)
  const nextAverage = custoMedioApos({ quantidadeAtual: currentQuantity, custoMedioAtual: currentAverage, quantidadeMovimento: movementQuantity,
    custoEntrada: inputCost, estornoEntrada: input.reverseReceipt })

  await client.query(
    `UPDATE erp.saldos_estoque
     SET quantidade_fisica = $4, custo_medio = $5, ultima_movimentacao_em = now(),
         atualizado_em = now(), versao = versao + 1
     WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
    [input.tenantId, input.produtoId, input.localEstoqueId, nextQuantity, nextAverage],
  )
  const created = await client.query(
    `INSERT INTO erp.movimentacoes_estoque
       (empresa_id, produto_id, local_estoque_id, documento_estoque_id, tipo, quantidade,
        custo_unitario, custo_medio_apos, saldo_apos, origem_tipo, origem_id,
        chave_idempotencia, criado_por, request_hash, data_operacional, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
       jsonb_build_object('motivo',$16::text) || jsonb_strip_nulls(jsonb_build_object('lote',$17::text,'validade',$18::text,'series',$19::jsonb)))
     RETURNING id, saldo_apos, custo_medio_apos`,
    [input.tenantId, input.produtoId, input.localEstoqueId, input.documentoEstoqueId || null,
      input.tipo, movementQuantity, inputCost, nextAverage, nextQuantity, input.origemTipo,
      input.origemId || null, input.chaveIdempotencia, input.actorId, requestHash, operationDate, input.motivo || null,
      input.lote?.trim() || null, input.validade || null, input.series?.length ? JSON.stringify(input.series) : null],
  )
  return created.rows[0]
}

/** Ajuste de custo médio: troca o custo do saldo sem mexer na quantidade e deixa o registro no histórico. */
async function applyAverageCostAdjustment(
  client: Pick<SQLClient, 'query'>,
  input: ActorInput & { produtoId: number; localEstoqueId: number; custoMedio: number; chaveIdempotencia: string; dataOperacional?: string; motivo: string },
) {
  if (!Number.isFinite(input.custoMedio) || input.custoMedio < 0 || input.custoMedio >= 1e12) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Custo médio inválido.')
  await stockLock(client, input.tenantId)
  const custo = Number(input.custoMedio.toFixed(6))
  const requestHash = fingerprint({ produto: input.produtoId, local: input.localEstoqueId, custo, tipo: 'ajuste_custo', data: input.dataOperacional })
  const duplicate = await client.query(`SELECT id, request_hash FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND chave_idempotencia = $2`, [input.tenantId, input.chaveIdempotencia])
  if (duplicate.rows[0]) { assertSameRequest(duplicate.rows[0].request_hash, requestHash); return { id: duplicate.rows[0].id } }
  const operationDate = dateText(input.dataOperacional)
  exigirRegra(validarDataMovimento({ data: operationDate, hoje: businessDay() }))
  await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'estoque', date: operationDate })
  const { balance } = await lockStockBalance(client, input.tenantId, input.produtoId, input.localEstoqueId)
  const quantity = Number(balance.quantidade_fisica || 0)
  if (quantity <= 0) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Só é possível ajustar o custo médio de um produto com saldo positivo neste local.')
  await client.query(
    `UPDATE erp.saldos_estoque SET custo_medio = $4, atualizado_em = now(), versao = versao + 1
     WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
    [input.tenantId, input.produtoId, input.localEstoqueId, custo],
  )
  const created = await client.query(
    `INSERT INTO erp.movimentacoes_estoque
       (empresa_id, produto_id, local_estoque_id, tipo, quantidade, custo_unitario, custo_medio_apos, saldo_apos, origem_tipo,
        chave_idempotencia, criado_por, request_hash, data_operacional, metadata)
     VALUES ($1, $2, $3, 'ajuste_custo', 0, $4, $4, $5, 'manual', $6, $7, $8, $9, jsonb_build_object('motivo', $10::text, 'custo_anterior', $11::numeric))
     RETURNING id, saldo_apos, custo_medio_apos`,
    [input.tenantId, input.produtoId, input.localEstoqueId, custo, quantity, input.chaveIdempotencia, input.actorId, requestHash, operationDate, input.motivo, Number(balance.custo_medio || 0)],
  )
  return created.rows[0]
}

export async function createFinalStockDocument(
  client: Pick<SQLClient, 'query'>,
  input: ActorInput & {
    tipo: string
    localEstoqueId: number
    entidadeId?: number | null
    vendaId?: number | null
    compraId?: number | null
    motivo?: string | null
    chaveIdempotencia: string
    items: StockItemInput[]
    movementType?: string
    originType?: string
    /** Produtos de um documento já confirmado: valem mesmo pausados ou com o controle de estoque desligado depois (ES-14). */
    historical?: boolean
  },
) {
  await stockLock(client, input.tenantId)
  const requestHash = fingerprint({ tipo: input.tipo, local: input.localEstoqueId, entidade: input.entidadeId || null, venda: input.vendaId || null, compra: input.compraId || null, motivo: input.motivo || null, items: input.items, movementType: input.movementType, originType: input.originType })
  const existing = await client.query(
    `SELECT id, request_hash FROM erp.documentos_estoque WHERE empresa_id = $1 AND chave_idempotencia = $2`,
    [input.tenantId, input.chaveIdempotencia],
  )
  if (existing.rows[0]) { assertSameRequest(existing.rows[0].request_hash, requestHash); return { id: existing.rows[0].id } }

  await assertErpPeriodOpen(client, {
    tenantId: input.tenantId,
    module: 'estoque',
    date: businessDay(),
  })

  const documentResult = await client.query(
    `INSERT INTO erp.documentos_estoque
       (empresa_id, tipo, data_documento, status, local_estoque_id, entidade_id,
        venda_id, compra_id, motivo, chave_idempotencia, finalizado_em, criado_por, atualizado_por, request_hash)
     VALUES ($1, $2, $10::date, 'finalizado', $3, $4, $5, $6, $7, $8, now(), $9, $9, $11)
     RETURNING id`,
    [input.tenantId, input.tipo, input.localEstoqueId, input.entidadeId || null,
      input.vendaId || null, input.compraId || null, input.motivo || null,
      input.chaveIdempotencia, input.actorId, businessDay(), requestHash],
  )
  const documentId = Number(documentResult.rows[0].id)
  for (const [index, item] of [...input.items].sort((a, b) => a.produtoId - b.produtoId).entries()) {
    const itemResult = await client.query(
       `INSERT INTO erp.documentos_estoque_itens
          (empresa_id, documento_estoque_id, produto_id, quantidade, custo_unitario,
           venda_item_id, compra_item_id, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
       [input.tenantId, documentId, item.produtoId, Math.abs(item.quantidade),
         Math.max(0, Number(item.custoUnitario || 0)), item.vendaItemId || null,
         item.compraItemId || null, input.actorId],
    )
    const direction = ['entrada', 'devolucao_cliente'].includes(input.tipo) ? 1 : -1
    const signedQuantity = input.tipo === 'ajuste' ? item.quantidade : Math.abs(item.quantidade) * direction
    await applyStockMovement(client, {
      ...input,
      produtoId: item.produtoId,
      quantidade: signedQuantity,
      custoUnitario: item.custoUnitario,
      documentoEstoqueId: documentId,
      tipo: input.movementType || (signedQuantity > 0 ? 'entrada' : 'saida'),
      origemTipo: input.originType || 'documento_estoque',
      origemId: input.compraId || input.vendaId || documentId,
      chaveIdempotencia: `${input.chaveIdempotencia}:item:${Number(itemResult.rows[0].id)}:${index}`,
      lote: item.lote, validade: item.validade, series: item.series,
    })
  }
  return { id: documentId }
}

/** ES-13: local de saída de cada linha. Sem local na venda, procura o saldo nos locais que permitem venda, com o preferido e o padrão primeiro. */
export async function chooseSaleLocations(client: Pick<SQLClient, 'query'>, input: ActorInput, saleLocation: number | null, lines: LinhaReserva[], preferido?: number | null) {
  if (!lines.length) return new Map<string, number>()
  if (saleLocation) await resolveStockLocation(client, { ...input, localEstoqueId: saleLocation, use: 'venda' })
  const query = () => client.query(
    `SELECT id, nome FROM erp.locais_estoque
     WHERE empresa_id = $1 AND ativo AND permite_venda AND excluido_em IS NULL AND ($2::bigint IS NULL OR id = $2)
     ORDER BY (id = $3) DESC NULLS LAST, padrao DESC, id`, [input.tenantId, saleLocation, preferido ?? null])
  let locations = (await query()).rows
  // Empresa sem nenhum local de venda: cria o padrão, ou explica por que o que existe não serve.
  if (!locations.length) { await resolveStockLocation(client, { ...input, use: 'venda' }); locations = (await query()).rows }
  const balances = (await client.query(
    `SELECT local_estoque_id, produto_id, quantidade_fisica - quantidade_reservada AS disponivel, erp.quantidade_vencida(empresa_id, produto_id, local_estoque_id) AS vencido FROM erp.saldos_estoque
     WHERE empresa_id = $1 AND produto_id = ANY($2::bigint[])`, [input.tenantId, [...new Set(lines.map(line => line.produtoId))]])).rows
  const chosen = escolherLocaisDaVenda({ linhas: lines, locais: locations.map(location => ({ id: Number(location.id), nome: String(location.nome),
    disponivel: Object.fromEntries(balances.filter(row => Number(row.local_estoque_id) === Number(location.id)).map(row => [Number(row.produto_id), Number(row.disponivel) - Number(row.vencido)])),
    vencido: Object.fromEntries(balances.filter(row => Number(row.local_estoque_id) === Number(location.id)).map(row => [Number(row.produto_id), Number(row.vencido)])) })) })
  exigirRegra(chosen.resultado)
  return new Map(lines.map(line => [line.id, chosen.locais.get(line.id)!]))
}

/** De onde vêm as peças: a venda ou a ordem de serviço (OS-05). Nomes fixos de tabela e coluna, nunca texto de fora. */
type OrigemDasPecas = { tipo: 'venda' | 'ordem_servico'; id: number }
const ITENS_DA_ORIGEM = {
  venda: { itens: 'erp.vendas_itens', documento: 'venda_id', item: 'venda_item_id', valendo: '' },
  ordem_servico: { itens: 'erp.ordens_servico_itens', documento: 'ordem_servico_id', item: 'ordem_servico_item_id', valendo: ` AND r.status IN ('ativa', 'atendida')` },
} as const

/** ES-32: linhas de kit que saem prontas, do saldo do próprio kit. Uma linha que já tem reserva continua como foi reservada. */
async function readyMadeKits(client: Pick<SQLClient, 'query'>, input: ActorInput, origem: OrigemDasPecas, saleLocation: number | null) {
  const nomes = ITENS_DA_ORIGEM[origem.tipo]
  const { rows } = await client.query(
    `SELECT i.id, i.produto_id, i.quantidade,
       EXISTS (SELECT 1 FROM erp.reservas_estoque r WHERE r.empresa_id = i.empresa_id AND r.${nomes.item} = i.id${nomes.valendo}) AS reservada,
       EXISTS (SELECT 1 FROM erp.reservas_estoque r WHERE r.empresa_id = i.empresa_id AND r.${nomes.item} = i.id AND r.produto_id = i.produto_id${nomes.valendo}) AS reservada_pronta
     FROM ${nomes.itens} i
     JOIN erp.produtos p ON p.empresa_id = i.empresa_id AND p.id = i.produto_id AND p.controla_estoque
     JOIN erp.kits_produtos k ON k.empresa_id = i.empresa_id AND k.produto_id = i.produto_id AND k.ativo AND k.excluido_em IS NULL
     WHERE i.empresa_id = $1 AND i.${nomes.documento} = $2 AND i.excluido_em IS NULL`, [input.tenantId, origem.id])
  if (!rows.length) return []
  const balances = (await client.query(
    `SELECT s.local_estoque_id, s.produto_id, s.quantidade_fisica - s.quantidade_reservada - erp.quantidade_vencida(s.empresa_id, s.produto_id, s.local_estoque_id) AS disponivel
     FROM erp.saldos_estoque s JOIN erp.locais_estoque l ON l.empresa_id = s.empresa_id AND l.id = s.local_estoque_id
     WHERE s.empresa_id = $1 AND s.produto_id = ANY($2::bigint[]) AND l.ativo AND l.permite_venda AND l.excluido_em IS NULL AND ($3::bigint IS NULL OR l.id = $3)
     ORDER BY l.padrao DESC, l.id`, [input.tenantId, [...new Set(rows.map(row => row.produto_id))], saleLocation])).rows
  const prontos = escolherKitsProntos({
    linhas: rows.filter(row => !row.reservada).map(row => ({ id: Number(row.id), produtoId: Number(row.produto_id), quantidade: Number(row.quantidade) })),
    saldos: balances.map(row => ({ produtoId: Number(row.produto_id), disponivel: Number(row.disponivel) })) })
  return [...rows.filter(row => row.reservada_pronta).map(row => Number(row.id)), ...prontos]
}

/** O que cada linha da venda ou da OS tira do estoque: o próprio produto, ou os componentes quando o kit não sai pronto. */
export async function linhasDeEstoque(client: Pick<SQLClient, 'query'>, input: ActorInput, origem: OrigemDasPecas, saleLocation: number | null) {
  const nomes = ITENS_DA_ORIGEM[origem.tipo]
  const kitsProntos = await readyMadeKits(client, input, origem, saleLocation)
  const { rows } = await client.query(
    `SELECT itens.id AS item_id,
       COALESCE(componentes.produto_componente_id, itens.produto_id) AS produto_id,
       itens.quantidade * COALESCE(componentes.quantidade, 1) AS quantidade,
       COALESCE(componente.nome, produtos.nome) AS produto,
       COALESCE(componente.permite_estoque_negativo, produtos.permite_estoque_negativo) AS permite_negativo
     FROM ${nomes.itens} AS itens
     JOIN erp.produtos AS produtos
       ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
     LEFT JOIN erp.kits_produtos AS kits
       ON kits.empresa_id = itens.empresa_id AND kits.produto_id = itens.produto_id
      AND kits.ativo AND kits.excluido_em IS NULL AND NOT itens.id = ANY($3::bigint[])
     LEFT JOIN erp.kits_produtos_itens AS componentes
       ON componentes.empresa_id = kits.empresa_id AND componentes.kit_id = kits.id
     LEFT JOIN erp.produtos AS componente
       ON componente.empresa_id = componentes.empresa_id AND componente.id = componentes.produto_componente_id
     WHERE itens.empresa_id = $1 AND itens.${nomes.documento} = $2 AND itens.excluido_em IS NULL
       -- A kit usually has no stock of its own: what decides is whether the product that moves (the component) controls stock.
       AND COALESCE(componente.controla_estoque, produtos.controla_estoque) ORDER BY produto_id, itens.id`,
    [input.tenantId, origem.id, kitsProntos],
  )
  return rows.map(row => ({ itemId: Number(row.item_id), produtoId: Number(row.produto_id), quantidade: Number(Number(row.quantidade).toFixed(4)), produto: String(row.produto), permiteNegativo: Boolean(row.permite_negativo) }))
}

export async function reserveStockForSale(client: Pick<SQLClient, 'query'>, input: ActorInput & { saleId: number; localPreferido?: number | null }) {
  await stockLock(client, input.tenantId)
  const saleResult = await client.query(
    `SELECT id, local_estoque_id FROM erp.vendas
     WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL`,
    [input.tenantId, input.saleId],
  )
  if (!saleResult.rows[0]) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Venda não encontrada para reservar estoque.')
  const saleLocation = Number(saleResult.rows[0].local_estoque_id || 0) || null
  const itens = await linhasDeEstoque(client, input, { tipo: 'venda', id: input.saleId }, saleLocation)

  const reserved = new Set((await client.query(
    `SELECT venda_item_id, produto_id FROM erp.reservas_estoque WHERE empresa_id = $1 AND venda_id = $2`, [input.tenantId, input.saleId],
  )).rows.map(row => `${row.venda_item_id}:${row.produto_id}`))
  const lineId = (item: { itemId: number; produtoId: number }) => `${item.itemId}:${item.produtoId}`
  const pending = itens.filter(item => !reserved.has(lineId(item)))
  const locations = await chooseSaleLocations(client, input, saleLocation, pending.map(item => ({ ...item, id: lineId(item) })), input.localPreferido)
  // A venda guarda um local: o escolhido nela ou o da primeira linha. A reserva de cada linha é que manda na entrega (VD-33).
  await client.query(
    `UPDATE erp.vendas SET local_estoque_id = COALESCE(local_estoque_id, $3), atualizado_por = $4
     WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, input.saleId, locations.values().next().value ?? await resolveStockLocation(client, { ...input, localEstoqueId: saleLocation, use: 'venda' }), input.actorId],
  )

  for (const item of pending) {
    const { produtoId, quantidade } = item
    const localEstoqueId = locations.get(lineId(item))!
    const { product, balance } = await lockStockBalance(client, input.tenantId, produtoId, localEstoqueId)
    const vencido = Number(balance.quantidade_vencida || 0) // ES-31
    const available = Number((Number(balance.quantidade_fisica || 0) - Number(balance.quantidade_reservada || 0) - vencido).toFixed(4))
    if (product.controla_serie) exigirRegra(validarQuantidadeSerie({ produto: String(product.nome), quantidade }))
    exigirRegra(validarReservaEstoque({ produto: String(product.nome), disponivel: available, vencido, quantidade, permiteNegativo: Boolean(product.permite_estoque_negativo) }))
    await client.query(
      `UPDATE erp.saldos_estoque
       SET quantidade_reservada = quantidade_reservada + $4, atualizado_em = now(), versao = versao + 1
       WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
      [input.tenantId, produtoId, localEstoqueId, quantidade],
    )
    await client.query(
      `INSERT INTO erp.reservas_estoque
         (empresa_id, produto_id, local_estoque_id, venda_id, venda_item_id, quantidade, criado_por, atualizado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [input.tenantId, produtoId, localEstoqueId, input.saleId, item.itemId, quantidade, input.actorId],
    )
  }
}

export async function releaseStockForSale(client: Pick<SQLClient, 'query'>, input: ActorInput & { saleId: number }) {
  await stockLock(client, input.tenantId)
  const reservations = await client.query(
    `SELECT * FROM erp.reservas_estoque
     WHERE empresa_id = $1 AND venda_id = $2 AND status = 'ativa' FOR UPDATE`,
    [input.tenantId, input.saleId],
  )
  for (const reservation of reservations.rows) {
    await lockStockBalance(client, input.tenantId, Number(reservation.produto_id), Number(reservation.local_estoque_id), true)
    await client.query(
      `UPDATE erp.saldos_estoque SET quantidade_reservada = greatest(quantidade_reservada - $4, 0),
         atualizado_em = now(), versao = versao + 1
       WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
      [input.tenantId, reservation.produto_id, reservation.local_estoque_id, Number(reservation.quantidade) - Number(reservation.quantidade_atendida || 0)],
    )
    await client.query(
      `UPDATE erp.reservas_estoque SET status = 'liberada', encerrada_em = now(), atualizado_por = $3
       WHERE empresa_id = $1 AND id = $2`,
      [input.tenantId, reservation.id, input.actorId],
    )
  }
}

export async function attendStockForSale(input: ActorInput & { saleId: number }) {
  return withTransaction(async (client) => {
    const saleResult = await client.query(
      `SELECT id, cliente_id, status, atendimento_status FROM erp.vendas
       WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.saleId],
    )
    const sale = saleResult.rows[0]
    if (!sale) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Venda não encontrada.')
    if (sale.atendimento_status === 'atendido') return { id: String(sale.id), status: 'confirmada', atendimento_status: 'atendido' }
    // VD-30 (regras/vendas.ts): mesma regra e mensagem da entrega parcial da tela.
    exigirRegra(validarEntrega({ situacao: String(sale.status), entrega: String(sale.atendimento_status) }))
    return runErpSystemEffects(client, 'erp.vendas.gerenciar', () => deliverLockedSale(client, input))
  })
}
/** Baixa do estoque reservado e fechamento da entrega da venda já carregada e travada. */
export async function deliverLockedSale(client: SQLClient, input: ActorInput & { saleId: number; automatica?: boolean }) {
  await stockLock(client, input.tenantId)
  const reservations = await client.query(
    `SELECT * FROM erp.reservas_estoque
     WHERE empresa_id = $1 AND venda_id = $2 AND status = 'ativa' FOR UPDATE`,
    [input.tenantId, input.saleId],
  )
  for (const reservation of reservations.rows) {
    await lockStockBalance(client, input.tenantId, Number(reservation.produto_id), Number(reservation.local_estoque_id), true)
    await client.query(
      `UPDATE erp.saldos_estoque SET quantidade_reservada = quantidade_reservada - $4,
         atualizado_em = now(), versao = versao + 1
       WHERE empresa_id = $1 AND produto_id = $2 AND local_estoque_id = $3`,
      [input.tenantId, reservation.produto_id, reservation.local_estoque_id, Number(reservation.quantidade) - Number(reservation.quantidade_atendida || 0)],
    )
    await applyStockMovement(client, {
      ...input,
      produtoId: Number(reservation.produto_id),
      localEstoqueId: Number(reservation.local_estoque_id),
      quantidade: -(Number(reservation.quantidade) - Number(reservation.quantidade_atendida || 0)),
      tipo: 'saida',
      origemTipo: 'venda',
      origemId: input.saleId,
      historical: true,
      chaveIdempotencia: `venda:${input.saleId}:reserva:${String(reservation.id)}:saida`,
    })
    await client.query(
      `UPDATE erp.reservas_estoque SET status = 'atendida', quantidade_atendida = quantidade,
         encerrada_em = now(), atualizado_por = $3
       WHERE empresa_id = $1 AND id = $2`,
      [input.tenantId, reservation.id, input.actorId],
    )
  }
  // Full delivery: every product item is delivered (the ERP screen's partial delivery keeps these per item).
  await client.query(
    `UPDATE erp.vendas_itens SET quantidade_atendida = quantidade, atualizado_por = $3
     WHERE empresa_id = $1 AND venda_id = $2 AND produto_id IS NOT NULL AND excluido_em IS NULL AND quantidade_atendida < quantidade`,
    [input.tenantId, input.saleId, input.actorId],
  )
  const updated = await client.query(
    `UPDATE erp.vendas SET atendimento_status = 'atendido', atendida_em = COALESCE(atendida_em, now()),
       versao = versao + 1, atualizado_por = $3
     WHERE empresa_id = $1 AND id = $2 RETURNING id::text, status, atendimento_status, fiscal_status, versao`,
    [input.tenantId, input.saleId, input.actorId],
  )
  await client.query(
    `INSERT INTO erp.vendas_eventos
       (empresa_id, venda_id, evento, status_anterior, status_novo, versao, dados, criado_por)
     VALUES ($1, $2, 'atendimento_concluido', 'confirmada', 'confirmada', $3, $4::jsonb, $5)`,
    [input.tenantId, input.saleId, Number(updated.rows[0].versao),
      JSON.stringify({ movimenta_estoque: reservations.rows.length > 0, ...(input.automatica ? { automatica: true } : {}) }), input.actorId],
  )
  return updated.rows[0]
}

/** O que saiu do estoque pela venda volta para o mesmo local, pelo custo da saída (desfazer e cancelar a venda). */
export async function returnDeliveredStock(client: SQLClient, input: ActorInput & { saleId: number; customerId: number; motivo: string }) {
  const { rows } = await client.query(
    `SELECT produto_id, local_estoque_id, sum(-quantidade)::float AS quantidade, (sum(-quantidade * custo_unitario) / nullif(sum(-quantidade), 0))::float AS custo
     FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND origem_tipo = 'venda' AND origem_id = $2 GROUP BY 1, 2 HAVING sum(-quantidade) > 0.00001 ORDER BY 2, 1`, [input.tenantId, input.saleId])
  for (const local of new Set(rows.map(row => Number(row.local_estoque_id))))
    await createFinalStockDocument(client, { tenantId: input.tenantId, actorId: input.actorId, tipo: 'devolucao_cliente', historical: true, localEstoqueId: local, entidadeId: input.customerId, vendaId: input.saleId,
      motivo: input.motivo.slice(0, 1000), chaveIdempotencia: `desfazer:${input.saleId}:local:${local}`,
      items: rows.filter(row => Number(row.local_estoque_id) === local).map(row => ({ produtoId: Number(row.produto_id), quantidade: Number(row.quantidade), custoUnitario: Number(row.custo) })) })
}

/** `lotes`: lotes que a nota traz, por item da compra. Item com lote ou série sem esses dados fica para o recebimento (CP-23). */
export async function receiveStockForPurchase(client: Pick<SQLClient, 'query'>, { lotes, ...input }: ActorInput & { purchaseId: number; lotes?: Map<number, Array<{ lote: string; quantidade: number; validade: string | null }>> }) {
  const purchaseResult = await client.query(
    `SELECT *
     FROM erp.compras WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL`,
    [input.tenantId, input.purchaseId],
  )
  const purchase = purchaseResult.rows[0]
  if (!purchase || !purchase.atualiza_estoque) return null
  const localEstoqueId = await resolveStockLocation(client, {
    ...input,
    localEstoqueId: Number(purchase.local_estoque_id || 0) || null,
    use: 'compra',
  })
  await client.query(
    `UPDATE erp.compras SET local_estoque_id = COALESCE(local_estoque_id, $3), atualizado_por = $4
     WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, input.purchaseId, localEstoqueId, input.actorId],
  )
  const itemsResult = await client.query(
    `SELECT itens.id, itens.produto_id, itens.quantidade - itens.quantidade_recebida AS quantidade,
       itens.total / NULLIF(itens.quantidade,0) AS custo_unitario, produtos.controla_lote, produtos.controla_serie
     FROM erp.compras_itens AS itens
     JOIN erp.produtos AS produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
     WHERE itens.empresa_id = $1 AND itens.compra_id = $2 AND itens.excluido_em IS NULL
       AND produtos.controla_estoque AND itens.quantidade > itens.quantidade_recebida`,
    [input.tenantId, input.purchaseId],
  )
  const lotesDo = (item: Record<string, unknown>) => item.controla_lote ? lotes?.get(Number(item.id)) ?? [] : []
  const received = itemsResult.rows.filter(item => !item.controla_serie && (!item.controla_lote || lotesDo(item).length > 0))
  if (received.length === 0) return null
  const fator = fatorCustoCompra(purchase)
  const document = await createFinalStockDocument(client, {
    ...input,
    tipo: 'entrada',
    localEstoqueId,
    entidadeId: Number(purchase.fornecedor_id),
    compraId: input.purchaseId,
    motivo: `Recebimento da compra ${input.purchaseId}`,
    chaveIdempotencia: `compra:${input.purchaseId}:recebimento`,
    originType: 'compra',
    items: received.flatMap((item) => {
      const line = { produtoId: Number(item.produto_id), quantidade: Number(item.quantidade), custoUnitario: Number(item.custo_unitario || 0) * fator, compraItemId: Number(item.id) }
      return item.controla_lote ? lotesDo(item).map(lote => ({ ...line, ...lote })) : [line]
    }),
  })
  await client.query(`UPDATE erp.compras_itens SET quantidade_recebida=quantidade,local_estoque_id=$3,atualizado_por=$4
    WHERE empresa_id=$1 AND compra_id=$2 AND id=ANY($5::bigint[])`,
    [input.tenantId,input.purchaseId,localEstoqueId,input.actorId,received.map(item=>item.id)])
  return document
}

/**
 * O que a compra trouxe sai do estoque, recebimento por recebimento, pelo custo de cada um. Com `itens` (CP-40, devolução de
 * parte), sai só a quantidade pedida de cada item, dos recebimentos mais novos para os mais antigos. O que já voltou não sai de novo.
 */
export async function reverseStockForPurchase(client: Pick<SQLClient, 'query'>, input: ActorInput & { purchaseId: number; originType?: 'devolucao_fornecedor'; itens?: Map<number, number> }) {
  await stockLock(client, input.tenantId)
  const { rows } = await client.query(
    `SELECT m.*, itens.compra_item_id, coalesce((SELECT sum(-e.quantidade) FROM erp.movimentacoes_estoque e
         WHERE e.empresa_id = m.empresa_id AND e.chave_idempotencia LIKE $3 || m.id || ':estorno%'), 0)::float AS devolvido
     FROM erp.movimentacoes_estoque m
     LEFT JOIN erp.documentos_estoque_itens itens ON itens.empresa_id = m.empresa_id AND itens.documento_estoque_id = m.documento_estoque_id
       AND itens.id = substring(m.chave_idempotencia FROM ':item:([0-9]+):[0-9]+$')::bigint
     WHERE m.empresa_id = $1 AND m.origem_tipo = 'compra' AND m.origem_id = $2 ORDER BY m.id FOR UPDATE OF m`,
    [input.tenantId, input.purchaseId, `compra:${input.purchaseId}:movimento:`],
  )
  const quatro = (valor: number) => Number(valor.toFixed(4))
  let saidas = rows.map(movement => ({ movement, quantidade: quatro(Number(movement.quantidade) - Number(movement.devolvido)) }))
  if (input.itens) {
    const faltam = new Map(input.itens)
    saidas = saidas.reverse().map(({ movement, quantidade }) => {
      const item = Number(movement.compra_item_id), parte = Math.min(quantidade, faltam.get(item) ?? 0)
      faltam.set(item, quatro((faltam.get(item) ?? 0) - parte))
      return { movement, quantidade: parte }
    })
    if ([...faltam.values()].some(resto => resto > 0)) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'O recebimento deste item não tem essa quantidade para devolver. Confira o histórico da compra.')
  }
  saidas = saidas.filter(saida => saida.quantidade !== 0)
  // Confere o total antes de estornar recebimento por recebimento: assim a recusa mostra o saldo real, e não o que restou no meio.
  const totals = new Map<string, { produtoId: number; localId: number; quantidade: number }>()
  for (const { movement, quantidade } of saidas) {
    const key = `${movement.produto_id}:${movement.local_estoque_id}`
    const total = totals.get(key) ?? { produtoId: Number(movement.produto_id), localId: Number(movement.local_estoque_id), quantidade: 0 }
    total.quantidade = quatro(total.quantidade + quantidade)
    totals.set(key, total)
  }
  for (const total of totals.values()) {
    if (total.quantidade <= 0) continue
    const { product, balance } = await lockStockBalance(client, input.tenantId, total.produtoId, total.localId, true)
    const fisico = Number(balance.quantidade_fisica || 0)
    exigirRegra(validarSaidaEstoque({ produto: String(product.nome), fisicoAtual: fisico, fisicoDepois: quatro(fisico - total.quantidade),
      reservado: Number(balance.quantidade_reservada || 0), permiteNegativo: Boolean(product.permite_estoque_negativo) }))
  }
  for (const { movement, quantidade } of saidas) {
    const devolvido = Number(movement.devolvido)
    await applyStockMovement(client, {
      ...input,
      produtoId: Number(movement.produto_id),
      localEstoqueId: Number(movement.local_estoque_id),
      quantidade: -quantidade,
      custoUnitario: Number(movement.custo_unitario || 0),
      tipo: 'estorno',
      origemTipo: input.originType || 'cancelamento_compra',
      origemId: input.purchaseId,
      historical: true,
      reverseReceipt: true,
      // O que já voltou entra na chave: cada devolução do mesmo recebimento é um estorno próprio.
      chaveIdempotencia: `compra:${input.purchaseId}:movimento:${String(movement.id)}:estorno${devolvido ? `:${devolvido}` : ''}`,
    })
  }
}

async function listStockOperationPage(
  tenantId: number,
  selectSql: string,
  orderBy: string,
  input: ErpOperationListInput,
  options?: OperationKpiOptions,
): Promise<ErpOperationPage> {
  return readOperationPage(tenantId, selectSql, orderBy, input, options)
}

// Movimentações: período (dia do movimento) e tipo (entrada, saída, ajuste, transferência). Sem cartões.
const MOVEMENT_TYPES: Record<string, string[]> = { entrada: ['entrada'], saida: ['saida'], ajuste: ['ajuste_entrada', 'ajuste_saida', 'ajuste_custo'], transferencia: ['transferencia_entrada', 'transferencia_saida'], estorno: ['estorno'] }
const MOVEMENT_FILTERS: OperationFilterOptions = {
  above: (f, push) => {
    const date = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''
    const types = String(f.tipo || '').split(',').flatMap(t => MOVEMENT_TYPES[t] ?? [])
    return (date(f.data_inicio) ? ` AND dia >= ${push(date(f.data_inicio))}::date` : '') + (date(f.data_fim) ? ` AND dia <= ${push(date(f.data_fim))}::date` : '')
      + (types.length ? ` AND tipo = ANY(${push(types)}::text[])` : '')
  },
}

// Inventários e transferências: período pela data do documento.
const PERIOD_FILTERS: OperationFilterOptions = {
  above: (f, push) => {
    const date = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''
    return (date(f.data_inicio) ? ` AND data >= ${push(date(f.data_inicio))}::date` : '') + (date(f.data_fim) ? ` AND data <= ${push(date(f.data_fim))}::date` : '')
  },
}

export async function listStockOperation(tenantId: number, resource: string, input: ErpOperationListInput = {}) {
  if (resource === 'posicao-estoque') {
    return listStockOperationPage(tenantId,
      `SELECT posicao.produto_id::text AS id, posicao.codigo, posicao.sku, posicao.produto,
         coalesce(nullif(trim(posicao.unidade_medida), ''), 'UN') AS unidade_medida, posicao.local_estoque, posicao.quantidade_fisica,
         posicao.quantidade_reservada, posicao.quantidade_disponivel, posicao.quantidade_vencida, posicao.custo_medio,
         round(posicao.valor_estoque, 2) AS valor_estoque, posicao.estoque_minimo, posicao.situacao,
         COALESCE(categorias.nome, '') AS categoria, posicao.local_estoque_id::text AS local_estoque_id, produtos.categoria_id::text AS categoria_id, produtos.preco_venda
       FROM erp.vw_posicao_estoque AS posicao
       JOIN erp.produtos AS produtos ON produtos.empresa_id = posicao.empresa_id AND produtos.id = posicao.produto_id
       LEFT JOIN erp.categorias_cadastro AS categorias ON categorias.empresa_id = produtos.empresa_id AND categorias.id = produtos.categoria_id
       WHERE posicao.empresa_id = $1`,
      'produto, local_estoque', input,
      { kind: 'estoque',
        above: (f, push) => (f.local_estoque_id ? ` AND local_estoque_id = ${push(f.local_estoque_id)}` : '') + (f.categoria_id ? ` AND categoria_id = ${push(f.categoria_id)}` : '') },
    )
  }
  if (resource === 'movimentacoes') {
    return listStockOperationPage(tenantId,
      `SELECT movimentos.id::text, movimentos.ocorrido_em AS data, produtos.nome AS produto, COALESCE(categorias.nome, '') AS categoria,
         locais.nome AS local, movimentos.tipo, movimentos.quantidade, movimentos.custo_unitario,
         movimentos.saldo_apos, movimentos.origem_tipo AS origem, coalesce(movimentos.data_operacional, (movimentos.ocorrido_em AT TIME ZONE coalesce(nullif(current_setting('app.erp_time_zone', true), ''), 'America/Sao_Paulo'))::date) AS dia
       FROM erp.movimentacoes_estoque AS movimentos
       JOIN erp.produtos AS produtos ON produtos.empresa_id = movimentos.empresa_id AND produtos.id = movimentos.produto_id
       LEFT JOIN erp.categorias_cadastro AS categorias ON categorias.empresa_id = produtos.empresa_id AND categorias.id = produtos.categoria_id
       JOIN erp.locais_estoque AS locais ON locais.empresa_id = movimentos.empresa_id AND locais.id = movimentos.local_estoque_id
       WHERE movimentos.empresa_id = $1`,
      'data DESC, id DESC', input, { ...MOVEMENT_FILTERS, kind: 'movimentacoes' },
    )
  }
  if (resource === 'locais-estoque') {
    return listStockOperationPage(tenantId,
      `SELECT id::text, nome, codigo, CASE WHEN padrao THEN 'Padrao' ELSE 'Secundario' END AS tipo,
         CASE WHEN ativo THEN 'ativo' ELSE 'inativo' END AS status, permite_venda, permite_compra
       FROM erp.locais_estoque WHERE empresa_id = $1 AND excluido_em IS NULL`,
      'tipo, nome', input,
    )
  }
  if (resource === 'inventarios') {
    return listStockOperationPage(tenantId,
      `SELECT inventarios.id::text, inventarios.numero, locais.nome AS local,
         inventarios.data_inventario AS data, inventarios.tipo, inventarios.status,
         count(itens.id)::int AS itens
       FROM erp.inventarios
       JOIN erp.locais_estoque AS locais ON locais.empresa_id = inventarios.empresa_id AND locais.id = inventarios.local_estoque_id
       LEFT JOIN erp.inventarios_itens AS itens ON itens.empresa_id = inventarios.empresa_id AND itens.inventario_id = inventarios.id
       WHERE inventarios.empresa_id = $1 AND inventarios.excluido_em IS NULL
       GROUP BY inventarios.id, locais.nome`,
      'data DESC, id DESC', input, { ...PERIOD_FILTERS, kind: 'inventarios' },
    )
  }
  if (resource === 'transferencias') {
    return listStockOperationPage(tenantId,
      `SELECT transferencias.id::text, transferencias.numero, origem.nome AS origem,
         destino.nome AS destino, transferencias.data_transferencia AS data, transferencias.status,
         count(itens.id)::int AS itens
       FROM erp.transferencias_estoque AS transferencias
       JOIN erp.locais_estoque AS origem ON origem.empresa_id = transferencias.empresa_id AND origem.id = transferencias.local_origem_id
       JOIN erp.locais_estoque AS destino ON destino.empresa_id = transferencias.empresa_id AND destino.id = transferencias.local_destino_id
       LEFT JOIN erp.transferencias_estoque_itens AS itens ON itens.empresa_id = transferencias.empresa_id AND itens.transferencia_id = transferencias.id
       WHERE transferencias.empresa_id = $1 AND transferencias.excluido_em IS NULL
       GROUP BY transferencias.id, origem.nome, destino.nome`,
      'data DESC, id DESC', input, PERIOD_FILTERS,
    )
  }
  if (resource === 'kits') {
    return listStockOperationPage(tenantId,
      `SELECT kits.id::text, produtos.nome AS produto, COALESCE(categorias.nome, '') AS categoria, produtos.codigo,
         count(itens.id)::int AS componentes, CASE WHEN kits.ativo THEN 'ativo' ELSE 'inativo' END AS status
       FROM erp.kits_produtos AS kits
       JOIN erp.produtos ON produtos.empresa_id = kits.empresa_id AND produtos.id = kits.produto_id
       LEFT JOIN erp.categorias_cadastro AS categorias ON categorias.empresa_id = produtos.empresa_id AND categorias.id = produtos.categoria_id
       LEFT JOIN erp.kits_produtos_itens AS itens ON itens.empresa_id = kits.empresa_id AND itens.kit_id = kits.id
       WHERE kits.empresa_id = $1 AND kits.excluido_em IS NULL
       GROUP BY kits.id, produtos.nome, produtos.codigo, categorias.nome`,
      'produto, id', input,
    )
  }
  if (resource === 'conversoes-unidades') {
    return listStockOperationPage(tenantId,
      `SELECT conversoes.id::text, produtos.nome AS produto, COALESCE(categorias.nome, '') AS categoria, conversoes.unidade_origem,
         conversoes.unidade_destino, conversoes.fator,
         CASE WHEN conversoes.ativo THEN 'ativo' ELSE 'inativo' END AS status
       FROM erp.conversoes_unidades_produto AS conversoes
       JOIN erp.produtos ON produtos.empresa_id = conversoes.empresa_id AND produtos.id = conversoes.produto_id
       LEFT JOIN erp.categorias_cadastro AS categorias ON categorias.empresa_id = produtos.empresa_id AND categorias.id = produtos.categoria_id
       WHERE conversoes.empresa_id = $1 AND conversoes.excluido_em IS NULL`,
      'produto, unidade_origem', input,
    )
  }
  throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Módulo de estoque desconhecido.')
}

export async function createStockOperation(input: ActorInput & { resource: string; values: Record<string, unknown>; idempotencyKey: string }) {
  if (!input.idempotencyKey?.trim() || input.idempotencyKey.length > 200) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Identificação da operação inválida.')
  return withTransaction(async (client) => {
    await stockLock(client, input.tenantId)
    const requestHash = fingerprint({ resource: input.resource, values: input.values })
    const previous = await client.query('SELECT request_hash, resultado FROM erp.operacoes_estoque WHERE empresa_id=$1 AND chave_idempotencia=$2', [input.tenantId, input.idempotencyKey])
    if (previous.rows[0]) { assertSameRequest(previous.rows[0].request_hash, requestHash); return previous.rows[0].resultado }
    const result = await createStockOperationWithClient(client, input)
    await client.query(`INSERT INTO erp.operacoes_estoque(empresa_id, recurso, chave_idempotencia, request_hash, resultado, criado_por) VALUES($1,$2,$3,$4,$5::jsonb,$6)`, [input.tenantId, input.resource, input.idempotencyKey, requestHash, JSON.stringify(result), input.actorId])
    return result
  })
}

async function createStockOperationWithClient(client: Pick<SQLClient, 'query'>, input: ActorInput & { resource: string; values: Record<string, unknown>; idempotencyKey: string }) {
  // The journal and all business effects share the same transaction.
  return (async () => {
    if (input.resource === 'locais-estoque') {
      const nome = optionalText(input.values.nome)
      const codigo = optionalText(input.values.codigo)
      if (!nome || !codigo) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Nome e código são obrigatórios.')
      const created = await client.query(
        `INSERT INTO erp.locais_estoque
           (empresa_id, nome, codigo, descricao, padrao, permite_venda, permite_compra, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id::text`,
        [input.tenantId, nome, codigo, optionalText(input.values.descricao), input.values.padrao === true || input.values.padrao === 'sim',
          input.values.permite_venda !== false && input.values.permite_venda !== 'nao',
          input.values.permite_compra !== false && input.values.permite_compra !== 'nao', input.actorId],
      )
      return created.rows[0]
    }
    if (input.resource === 'movimentacoes' && Array.isArray(input.values.itens)) {
      // Vários produtos numa operação só (tudo ou nada). Tipo, local, data e motivo valem para todas as linhas.
      const lines = input.values.itens as Record<string, unknown>[]
      if (!lines.length || lines.length > 100) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Informe entre 1 e 100 produtos.')
      const ids: string[] = []
      for (const [index, line] of lines.entries()) {
        const { itens: _ignored, ...common } = input.values
        void _ignored
        const created = await createStockOperationWithClient(client, { ...input, idempotencyKey: `${input.idempotencyKey}:${index}`, values: { ...common, ...line } })
        ids.push(String(created.id))
      }
      return { id: ids[0], ids }
    }
    if (input.resource === 'movimentacoes' && input.values.tipo === 'ajuste_custo') {
      const produtoId = requiredId(input.values.produto_id, 'Produto')
      const localEstoqueId = await resolveStockLocation(client, { ...input, localEstoqueId: requiredId(input.values.local_estoque_id, 'Local de estoque') })
      const motivo = optionalText(input.values.motivo)
      if (!motivo) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Informe o motivo do ajuste.')
      if (input.values.custo_unitario === undefined || input.values.custo_unitario === '') throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Informe o novo custo médio.')
      return applyAverageCostAdjustment(client, { ...input, produtoId, localEstoqueId, custoMedio: decimal(input.values.custo_unitario, 'Custo médio', true),
        chaveIdempotencia: input.idempotencyKey, dataOperacional: dateText(input.values.data), motivo })
    }
    if (input.resource === 'movimentacoes') {
      const produtoId = requiredId(input.values.produto_id, 'Produto')
      const localEstoqueId = await resolveStockLocation(client, {
        ...input,
        localEstoqueId: requiredId(input.values.local_estoque_id, 'Local de estoque'),
      })
      let quantidade = decimal(input.values.quantidade, 'Quantidade')
      let custoUnitario = input.values.custo_unitario === undefined || input.values.custo_unitario === '' ? undefined : decimal(input.values.custo_unitario, 'Custo unitário', true)
      if (input.values.unidade) {
        const conversion = await client.query(`SELECT coalesce(nullif(trim(p.unidade_medida), ''), 'UN') AS unidade_medida, c.fator FROM erp.produtos p LEFT JOIN erp.conversoes_unidades_produto c ON c.empresa_id=p.empresa_id AND c.produto_id=p.id AND lower(c.unidade_origem)=lower($3) AND lower(c.unidade_destino)=lower(coalesce(nullif(trim(p.unidade_medida), ''), 'UN')) AND c.ativo AND c.excluido_em IS NULL WHERE p.empresa_id=$1 AND p.id=$2`, [input.tenantId, produtoId, String(input.values.unidade)])
        const unit = conversion.rows[0]
        if (!unit) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Produto não encontrado.')
        if (String(input.values.unidade).toLowerCase() !== String(unit.unidade_medida).toLowerCase()) {
          if (!unit.fator) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Conversão para a unidade de estoque não cadastrada.')
          quantidade = decimal(quantidade * Number(unit.fator), 'Quantidade convertida')
          if (custoUnitario !== undefined) custoUnitario /= Number(unit.fator)
        }
      }
      const tipo = String(input.values.tipo || 'entrada')
      if (!['entrada', 'saida', 'ajuste_entrada', 'ajuste_saida'].includes(tipo)) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Tipo de movimento inválido.')
      if (tipo.startsWith('ajuste') && !optionalText(input.values.motivo)) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Informe o motivo do ajuste.')
      const signed = ['saida', 'ajuste_saida'].includes(tipo) ? -quantidade : quantidade
      return applyStockMovement(client, {
        ...input,
        produtoId,
        localEstoqueId,
        quantidade: signed,
        custoUnitario,
        tipo,
        origemTipo: 'manual',
        chaveIdempotencia: input.idempotencyKey,
        dataOperacional: dateText(input.values.data),
        motivo: optionalText(input.values.motivo),
        lote: optionalText(input.values.lote), validade: optionalText(input.values.validade) ? dateText(input.values.validade) : null,
        series: stockSerials(input.values.series),
      })
    }
    if (input.resource === 'inventarios') {
      const operationDate = dateText(input.values.data)
      exigirRegra(validarDataMovimento({ data: operationDate, hoje: businessDay(), operacao: 'contagem' }))
      const localEstoqueId = requiredId(input.values.local_estoque_id, 'Local de estoque')
      await resolveStockLocation(client, { ...input, localEstoqueId })
      const items = Array.isArray(input.values.itens) ? input.values.itens as Record<string, unknown>[] : [input.values]
      if (!items.length || items.length > 200) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Informe entre 1 e 200 itens de contagem.')
      const productIds = items.map(item => requiredId(item.produto_id, 'Produto'))
      if (new Set(productIds).size !== productIds.length) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Produto repetido na contagem.')
      // "Salvar para depois": guarda a contagem como em andamento, sem ajustar o estoque. Ao continuar, a mesma
      // contagem é atualizada; ao concluir, as diferenças viram ajustes.
      const draft = input.values.salvar_para_depois === true || input.values.salvar_para_depois === 'sim'
      const continuing = input.values.inventario_id === undefined || input.values.inventario_id === '' || input.values.inventario_id === null ? null : requiredId(input.values.inventario_id, 'Inventário')
      // ES-21: o que já estava contado vale para a hora da contagem; o que entrou ou saiu depois fica de fora da diferença.
      const counts = new Map<number, { contada: number; sistema: number; contadoEm: unknown }>()
      let inventoryId: number
      if (continuing) {
        const found = await client.query(`SELECT id, status, local_estoque_id FROM erp.inventarios WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`, [input.tenantId, continuing])
        if (!found.rows[0]) throw new ErpDomainError('NOT_FOUND', 'Inventário não encontrado.', 404)
        if (found.rows[0].status !== 'em_contagem') throw new ErpDomainError('INVALID_STATE', 'Este inventário já foi concluído.', 409)
        if (Number(found.rows[0].local_estoque_id) !== localEstoqueId) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'O local da contagem não pode ser trocado.')
        inventoryId = continuing
        const saved = await client.query(`SELECT produto_id, quantidade_contada, quantidade_sistema, contado_em FROM erp.inventarios_itens WHERE empresa_id = $1 AND inventario_id = $2 AND quantidade_contada IS NOT NULL`, [input.tenantId, inventoryId])
        for (const row of saved.rows) counts.set(Number(row.produto_id), { contada: Number(row.quantidade_contada), sistema: Number(row.quantidade_sistema), contadoEm: row.contado_em })
        await client.query(`DELETE FROM erp.inventarios_itens WHERE empresa_id = $1 AND inventario_id = $2`, [input.tenantId, inventoryId])
        await client.query(
          `UPDATE erp.inventarios SET data_inventario = $3, status = $4, finalizado_em = CASE WHEN $4 = 'finalizado' THEN now() END,
             metadata = metadata || $5::jsonb, atualizado_por = $6, atualizado_em = now(), versao = versao + 1
           WHERE empresa_id = $1 AND id = $2`,
          [input.tenantId, inventoryId, operationDate, draft ? 'em_contagem' : 'finalizado', JSON.stringify({ motivo: optionalText(input.values.motivo) }), input.actorId],
        )
      } else {
        const number = optionalText(input.values.numero) || await nextDocumentNumber(client, input.tenantId, 'inventario', operationDate)
        const inventory = await client.query(
          `INSERT INTO erp.inventarios
             (empresa_id, numero, local_estoque_id, data_inventario, tipo, status, iniciado_em, finalizado_em, criado_por, atualizado_por, chave_idempotencia, metadata)
           VALUES ($1, $2, $3, $4, 'parcial', $7, now(), CASE WHEN $7 = 'finalizado' THEN now() END, $5, $5, $6, $8::jsonb) RETURNING id`,
          [input.tenantId, number, localEstoqueId, operationDate, input.actorId, input.idempotencyKey, draft ? 'em_contagem' : 'finalizado', JSON.stringify({ motivo: optionalText(input.values.motivo) })],
        )
        inventoryId = Number(inventory.rows[0].id)
      }
      // A contagem salva só continua valendo se a quantidade é a mesma e a pessoa não disse que contou de novo.
      const savedCount = (item: Record<string, unknown>, counted: number) => {
        const saved = counts.get(Number(item.produto_id))
        return saved && saved.contada === counted && item.recontado !== true && item.recontado !== 'sim' ? saved : null
      }
      if (draft) {
        // Na contagem em andamento a quantidade pode ficar em branco (produto ainda não contado).
        for (const item of items) {
          const produtoId = requiredId(item.produto_id, 'Produto')
          const blank = item.quantidade_contada === undefined || item.quantidade_contada === null || item.quantidade_contada === ''
          const counted = blank ? null : quantity(item.quantidade_contada, 'Quantidade contada', true)
          const saved = counted === null ? null : savedCount(item, counted)
          await client.query(
            `INSERT INTO erp.inventarios_itens (empresa_id, inventario_id, produto_id, quantidade_sistema, quantidade_contada, custo_medio, contado_em, criado_por, atualizado_por)
             SELECT $1, $2, $3, coalesce($7::numeric, s.quantidade_fisica, 0), $4, coalesce(s.custo_medio, 0), CASE WHEN $4::numeric IS NULL THEN NULL ELSE coalesce($8::timestamptz, now()) END, $5, $5
             FROM erp.produtos p LEFT JOIN erp.saldos_estoque s ON s.empresa_id = p.empresa_id AND s.produto_id = p.id AND s.local_estoque_id = $6
             WHERE p.empresa_id = $1 AND p.id = $3 AND p.ativo AND p.excluido_em IS NULL AND p.controla_estoque RETURNING id`,
            [input.tenantId, inventoryId, produtoId, counted, input.actorId, localEstoqueId, saved?.sistema ?? null, saved?.contadoEm ?? null],
          ).then(result => { if (!result.rows[0]) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'A contagem aceita produtos ativos que controlam estoque.') })
        }
        return { id: String(inventoryId), status: 'em_contagem' }
      }
      for (const item of [...items].sort((a,b) => Number(a.produto_id) - Number(b.produto_id))) {
      const produtoId = requiredId(item.produto_id, 'Produto')
      const counted = quantity(item.quantidade_contada, 'Quantidade contada', true)
      const balance = await lockStockBalance(client, input.tenantId, produtoId, localEstoqueId)
      const systemQuantity = Number(balance.balance.quantidade_fisica || 0)
      if (item.quantidade_sistema !== undefined && Number(item.quantidade_sistema) !== systemQuantity) throw new ErpDomainError('STOCK_COUNT_CONFLICT', 'O saldo mudou desde a revisão. Confira a contagem novamente.', 409)
      const saved = savedCount(item, counted), countedAgainst = saved?.sistema ?? systemQuantity
      await client.query(
        `INSERT INTO erp.inventarios_itens
           (empresa_id, inventario_id, produto_id, quantidade_sistema, quantidade_contada, custo_medio, contado_em, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, coalesce($8::timestamptz, now()), $7, $7)`,
        [input.tenantId, inventoryId, produtoId, countedAgainst, counted, Number(balance.balance.custo_medio || 0), input.actorId, saved?.contadoEm ?? null],
      )
      const { diferenca: difference, resultado } = diferencaDaContagem({ produto: String(balance.product.nome), contado: counted, sistemaNaContagem: countedAgainst, sistemaAgora: systemQuantity })
      exigirRegra(resultado)
      if (difference !== 0) {
        await applyStockMovement(client, {
          ...input,
          produtoId,
          localEstoqueId,
          quantidade: difference,
          custoUnitario: systemQuantity > 0 ? Number(balance.balance.custo_medio || 0) : undefined,
          tipo: difference > 0 ? 'ajuste_entrada' : 'ajuste_saida',
          origemTipo: 'inventario',
          origemId: inventoryId,
          chaveIdempotencia: `inventario:${inventoryId}:produto:${produtoId}`,
          dataOperacional: operationDate,
        })
      }
      }
      return { id: String(inventoryId), status: 'finalizado' }
    }
    if (input.resource === 'transferencias') {
      const operationDate = dateText(input.values.data)
      exigirRegra(validarDataMovimento({ data: operationDate, hoje: businessDay(), operacao: 'transferencia' }))
      const originId = requiredId(input.values.local_origem_id, 'Local de origem')
      const destinationId = requiredId(input.values.local_destino_id, 'Local de destino')
      if (originId === destinationId) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Origem e destino devem ser diferentes.')
      await resolveStockLocation(client, { ...input, localEstoqueId: originId, aceitaDesativado: true }) // ES-22
      await resolveStockLocation(client, { ...input, localEstoqueId: destinationId })
      const produtoId = requiredId(input.values.produto_id, 'Produto')
      const quantidade = quantity(input.values.quantidade, 'Quantidade')
      const origin = await lockStockBalance(client, input.tenantId, produtoId, originId)
      await lockStockBalance(client, input.tenantId, produtoId, destinationId)
      const cost = Number(origin.balance.custo_medio)
      const number = optionalText(input.values.numero) || await nextDocumentNumber(client, input.tenantId, 'transferencia_estoque')
      const transfer = await client.query(
        `INSERT INTO erp.transferencias_estoque
           (empresa_id, numero, local_origem_id, local_destino_id, data_transferencia, status,
            chave_idempotencia, finalizada_em, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, 'finalizada', $6, now(), $7, $7) RETURNING id`,
        [input.tenantId, number, originId, destinationId, dateText(input.values.data), input.idempotencyKey, input.actorId],
      )
      const transferId = Number(transfer.rows[0].id)
      await client.query(
        `INSERT INTO erp.transferencias_estoque_itens
           (empresa_id, transferencia_id, produto_id, quantidade, criado_por)
         VALUES ($1, $2, $3, $4, $5)`,
        [input.tenantId, transferId, produtoId, quantidade, input.actorId],
      )
      await applyStockMovement(client, {
        ...input, produtoId, localEstoqueId: originId, quantidade: -quantidade, custoUnitario: cost, dataOperacional: operationDate,
        tipo: 'transferencia_saida', origemTipo: 'transferencia', origemId: transferId, lote: optionalText(input.values.lote),
        chaveIdempotencia: `${input.idempotencyKey}:saida`,
      })
      await applyStockMovement(client, {
        ...input, produtoId, localEstoqueId: destinationId, quantidade, custoUnitario: cost, dataOperacional: operationDate,
        tipo: 'transferencia_entrada', origemTipo: 'transferencia', origemId: transferId, series: stockSerials(input.values.series),
        chaveIdempotencia: `${input.idempotencyKey}:entrada`,
      })
      return { id: String(transferId), status: 'finalizada' }
    }
    if (input.resource === 'kits') {
      const produtoId = requiredId(input.values.produto_id, 'Produto do kit')
      const componentId = requiredId(input.values.produto_componente_id, 'Produto componente')
      if (produtoId === componentId) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'O produto não pode ser componente dele mesmo.')
      const nested = await client.query(`SELECT 1 FROM erp.kits_produtos WHERE empresa_id=$1 AND produto_id=$2 AND ativo AND excluido_em IS NULL UNION ALL SELECT 1 FROM erp.kits_produtos_itens i JOIN erp.kits_produtos k ON k.empresa_id=i.empresa_id AND k.id=i.kit_id AND k.ativo AND k.excluido_em IS NULL WHERE i.empresa_id=$1 AND i.produto_componente_id=$3`, [input.tenantId, componentId, produtoId])
      if (nested.rows.length) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Kits aninhados não são permitidos. Selecione componentes individuais.')
      const created = await client.query(
        `INSERT INTO erp.kits_produtos (empresa_id, produto_id, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $3)
         ON CONFLICT (empresa_id, produto_id) DO UPDATE SET ativo = true, atualizado_por = EXCLUDED.atualizado_por
         RETURNING id`,
        [input.tenantId, produtoId, input.actorId],
      )
      const kitId = Number(created.rows[0].id)
      await client.query(
        `INSERT INTO erp.kits_produtos_itens
           (empresa_id, kit_id, produto_componente_id, quantidade, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $5)
         ON CONFLICT (empresa_id, kit_id, produto_componente_id)
         DO UPDATE SET quantidade = EXCLUDED.quantidade, atualizado_por = EXCLUDED.atualizado_por`,
        [input.tenantId, kitId, componentId, decimal(input.values.quantidade, 'Quantidade'), input.actorId],
      )
      return { id: String(kitId) }
    }
    if (input.resource === 'conversoes-unidades') {
      const produtoId = requiredId(input.values.produto_id, 'Produto')
      const origin = optionalText(input.values.unidade_origem)?.toUpperCase()
      const destination = optionalText(input.values.unidade_destino)?.toUpperCase()
      if (!origin || !destination) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'As unidades de origem e destino são obrigatorias.')
      if (origin === destination) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'As unidades precisam ser diferentes.')
      const product = (await client.query("SELECT coalesce(nullif(trim(unidade_medida), ''), 'UN') AS unidade FROM erp.produtos WHERE empresa_id=$1 AND id=$2 AND ativo AND excluido_em IS NULL FOR UPDATE", [input.tenantId, produtoId])).rows[0]
      if (!product) throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Selecione um produto ativo da empresa.')
      if (destination !== String(product.unidade).toUpperCase()) throw new ErpDomainError('STOCK_OPERATION_INVALID', `A unidade de destino deve ser a unidade de estoque do produto: ${String(product.unidade)}.`)

      const created = await client.query(
        `INSERT INTO erp.conversoes_unidades_produto
           (empresa_id, produto_id, unidade_origem, unidade_destino, fator, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $6)
         ON CONFLICT (empresa_id, produto_id, lower(unidade_origem), lower(unidade_destino))
           WHERE excluido_em IS NULL AND ativo
         DO UPDATE SET fator = EXCLUDED.fator, atualizado_por = EXCLUDED.atualizado_por
         RETURNING id::text`,
        [input.tenantId, produtoId, origin, destination, decimal(input.values.fator, 'Fator'), input.actorId],
      )
      return created.rows[0]
    }
    throw new ErpDomainError('STOCK_OPERATION_INVALID', 'Operação de estoque desconhecida.')
  })()
}
