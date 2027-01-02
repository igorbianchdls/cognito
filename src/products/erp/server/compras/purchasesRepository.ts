import { listKpiClause, listWithKpisSql } from '../core/listKpis'
import { createdRangeClause, valueRangeClause } from '../../shared/listRangeFilters'
import { kpiColumns } from '../financeiro/financeKpis'
// Part of the ERP repository, split by area from erpRepository.ts. erpRepository.ts re-exports the public names.
import { ehPedidoDeCompra, validarCadastroAtivo, validarCancelamentoCompra, validarCancelamentoRestanteCompra, validarConfirmacaoCompra, validarContaPagarDaCompra, validarDevolucaoCompra, validarEdicaoCompra, validarNotaDeCompra, validarQuantidadeDevolucaoCompra } from '../../regras/compras'
import { conferirVersao, versaoMudou } from '../../regras/geral'
import { validarParcelas } from '../../regras/geral'
import { exigirRegra } from '../core/exigirRegra'
import { validarPrevisao } from '../../regras/contas-receber'
import { runQuery, runWithErpTransactionClient, runErpSystemEffects, withTransaction, type SQLClient } from '@/lib/postgres'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { nextDocumentNumber } from '@/products/erp/server/core/documentNumbers'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import {
    receiveStockForPurchase,
    reverseStockForPurchase
} from '@/products/erp/server/estoque/stockRepository'
import { parseNfeXml } from '@/products/erp/server/fiscal/nfe/nfeParser'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { discountAmount, lineTotal } from '@/products/erp/shared/erpMoney'
import type { ErpEntityRecord } from '@/products/erp/shared/types'
import { limparDocumento } from '@/products/erp/shared/cpfCnpj'
import { assertCommercialReplay as assertOperationReplay, commercialRequest } from '../vendas/commercialIdempotency'
import { financialCompositionSql } from '../financeiro/financialComposition'
import { FINANCIAL_CATEGORY_LEAF_SQL, paymentMethodId } from '../financeiro/receivablesPayablesRepository'
import { appendPagination, appendRecordStatusFilter, appendSearch, booleanValue, dateText, jsonObject, money, normalizedIdempotencyKey, numericId, optionalNumericId, optionalText, positiveMoney, text, type ConfirmErpPurchaseResult, type CreateInput, type IdActionInput, type InstallmentRow, type ListInput, type NormalizedInstallment, type PurchaseItemInput, type PurchaseRow, type ReceivableRow } from '../core/repositoryCore'
import { requireOperationKey } from '../financeiro/settlementIdentity'
import { parcelasDaNota } from './parcelasDaNota'
import { toStockUnit, type PurchaseLine } from './purchaseUnits'
import { reduzirDocumento, travarTituloDoDocumento } from '../core/reducaoDocumento'

function purchaseType(value: unknown) {
  return text(value).toLowerCase() === 'servico' ? 'servico' : 'produto'
}
function purchaseMovement(value: unknown) {
  const normalized = text(value).toLowerCase()
  if (['cotacao', 'pedido_recorrente', 'pedido_compra', 'compra'].includes(normalized)) return normalized
  return 'cotacao'
}
function purchaseStatusForMovement(movement: string) {
  if (movement === 'compra') return 'recebida'
  if (movement === 'pedido_compra' || movement === 'pedido_recorrente') return 'confirmada'
  return 'rascunho'
}
function normalizePurchaseItems(values: Record<string, unknown>): PurchaseItemInput[] {
  const rawItems = Array.isArray(values.itens) ? values.itens : [{
    produto_id: values.produto_id,
    servico_id: values.servico_id,
    descricao: values.descricao,
    detalhes: values.detalhes,
    unidade: values.unidade,
    quantidade: values.quantidade,
    valor_unitario: values.valor_unitario,
    percentual_desconto: values.percentual_desconto,
    valor_desconto: values.valor_desconto,
  }]

  if (rawItems.length === 0) throw new ErpDomainError('VALIDATION_ERROR', 'Adicione pelo menos um item a compra.')
  return rawItems.map((rawItem, index) => {
    const item = rawItem as Record<string, unknown>
    const produtoId = optionalNumericId(item.produto_id)
    const servicoId = optionalNumericId(item.servico_id)
    if ((produtoId ? 1 : 0) + (servicoId ? 1 : 0) !== 1) {
      throw new ErpDomainError('VALIDATION_ERROR', `Selecione um produto ou serviço no item ${index + 1}.`)
    }

    const quantidade = Number(String(item.quantidade ?? 1).replace(',', '.'))
    const valorUnitario = Number(String(item.valor_unitario ?? 0).replace(',', '.'))
    const percentual = item.percentual_desconto == null || item.percentual_desconto === ''
      ? null
      : Number(String(item.percentual_desconto).replace(',', '.'))
    if (!Number.isFinite(quantidade) || quantidade <= 0) throw new ErpDomainError('VALIDATION_ERROR', `Quantidade do item ${index + 1} inválida.`)
    if (!Number.isFinite(valorUnitario) || valorUnitario < 0) throw new ErpDomainError('VALIDATION_ERROR', `Valor unitário do item ${index + 1} inválido.`)
    if (percentual != null && (!Number.isFinite(percentual) || percentual < 0 || percentual > 100)) {
      throw new ErpDomainError('VALIDATION_ERROR', `Desconto percentual do item ${index + 1} inválido.`)
    }

    // Conta em centavos exatos: em ponto flutuante, 21,625 × 34,12 dava um centavo a menos e o banco recusava a compra.
    const valorBruto = lineTotal(quantidade, valorUnitario)
    const informedDiscount = item.valor_desconto == null || item.valor_desconto === ''
      ? null
      : money(item.valor_desconto)
    const valorDesconto = informedDiscount ?? discountAmount(valorBruto, percentual || 0, 'percentual')
    if (valorDesconto > valorBruto) throw new ErpDomainError('VALIDATION_ERROR', `Desconto do item ${index + 1} supera o valor bruto.`)

    return {
      produtoId,
      servicoId,
      descricao: optionalText(item.descricao) || '', // empty: the insert takes the catalog name
      detalhes: optionalText(item.detalhes),
      unidade: optionalText(item.unidade),
      quantidade,
      valorUnitario,
      percentualDesconto: percentual,
      valorDesconto,
      valorBruto,
      valorLiquido: Number((valorBruto - valorDesconto).toFixed(2)),
    }
  })
}
function validatePurchaseInstallments(purchase: PurchaseRow, installments: NormalizedInstallment[]) {
  for (const installment of installments) {
    if (!dateText(installment.dataVencimento)) throw new ErpDomainError('VALIDATION_ERROR', `Vencimento da parcela ${installment.numeroParcela} inválido.`)
    if (money(installment.valor) <= 0) throw new ErpDomainError('VALIDATION_ERROR', `Valor da parcela ${installment.numeroParcela} inválido.`)
  }
  // GE-11, GE-12 (regras/geral.ts)
  exigirRegra(validarParcelas({ valores: installments.map(i => i.valor), numeros: installments.map(i => i.numeroParcela), vencimentos: installments.map(i => i.dataVencimento), total: money(purchase.total), documento: 'da compra' }))
  return installments
}
function normalizePurchaseInstallments(purchase: PurchaseRow): NormalizedInstallment[] {
  const paymentCondition = purchase.condicao_pagamento as { parcelas?: unknown } | null
  const installments = Array.isArray(paymentCondition?.parcelas) ? paymentCondition.parcelas : []
  const normalized = installments.map((installment, index): NormalizedInstallment => {
      const item = installment as Record<string, unknown>
      const value = positiveMoney(item.valor)
      const dueDate = dateText(item.data_vencimento)
      if (!value) throw new ErpDomainError('VALIDATION_ERROR', `Valor da parcela ${index + 1} inválido.`)
      if (!dueDate) throw new ErpDomainError('VALIDATION_ERROR', `Vencimento da parcela ${index + 1} inválido.`)

      return {
        numeroParcela: Number(item.numero_parcela || index + 1),
        descricao: optionalText(item.descricao) || `Parcela ${index + 1}`,
        dataVencimento: dueDate,
        valor: value,
        percentual: item.percentual == null ? null : Number(item.percentual),
        contaFinanceiraId: paymentMethodId(item.conta_financeira_id),
        metodoPagamentoId: paymentMethodId(item.metodo_pagamento_id),
        observacoes: optionalText(item.observacoes),
      }
    })

  if (normalized.length > 0) return validatePurchaseInstallments(purchase, normalized)

  return validatePurchaseInstallments(purchase, [{
    numeroParcela: 1,
    descricao: 'Parcela 1',
    dataVencimento: dateText(purchase.data_compra) || erpToday(),
    valor: money(purchase.total),
  }])
}
async function resolvePurchaseInstallments(client: Pick<SQLClient, 'query'>, purchase: PurchaseRow) {
  const plannedResult = await client.query(
    `SELECT id, numero_parcela, descricao, data_vencimento, valor, percentual, conta_financeira_id, metodo_pagamento_id, observacoes
     FROM erp.compras_parcelas_previstas
     WHERE empresa_id = $1
       AND compra_id = $2
       AND excluido_em IS NULL
     ORDER BY numero_parcela ASC, id ASC`,
    [purchase.empresa_id, purchase.id],
  )
  if (plannedResult.rows.length === 0) return normalizePurchaseInstallments(purchase)

  return validatePurchaseInstallments(purchase, plannedResult.rows.map((row) => ({
    numeroParcela: Number(row.numero_parcela),
    descricao: optionalText(row.descricao),
    dataVencimento: dateText(row.data_vencimento) || '',
    valor: money(row.valor),
    percentual: row.percentual == null ? null : Number(row.percentual),
    contaFinanceiraId: paymentMethodId(row.conta_financeira_id),
    metodoPagamentoId: paymentMethodId(row.metodo_pagamento_id),
    observacoes: optionalText(row.observacoes),
    commercialForecastId: row.id as string | number,
  })))
}
export async function createOrUpdatePurchasePayable(
  client: Pick<SQLClient, 'query'>,
  purchase: PurchaseRow,
  actorId: number,
  type: 'previsao' | 'efetivo',
  numeroDocumento: unknown = purchase.numero,
) {
  if (!purchase.gera_financeiro || money(purchase.total) <= 0) return null
  exigirRegra(validarContaPagarDaCompra({ tipoMovimento: String(purchase.tipo_movimento), previsao: type === 'previsao' })) // CP-13 (antes no banco, BD-42), CP-14

  const installments = await resolvePurchaseInstallments(client, purchase)
  const existing = await fetchPayableForPurchase(client, Number(purchase.empresa_id), purchase.id)
  let payable: ReceivableRow

  if (existing) {
    // CR-09 (antes BD-31 no banco): título efetivado ou utilizado não volta a previsão.
    if (type === 'previsao') exigirRegra(validarPrevisao({ efetivado: existing.payable.tipo_lancamento === 'efetivo',
      utilizado: existing.payable.status === 'pago' || existing.payable.status === 'parcial' }))
    if (existing.payable.status === 'pago' || existing.payable.status === 'parcial') {
      if (type !== existing.payable.tipo_lancamento) {
        throw new ErpDomainError('VALIDATION_ERROR', 'Não e possível alterar a natureza de uma conta que já possui pagamento.')
      }
      return existing
    }

    const updated = await client.query(
      `UPDATE erp.contas_pagar
       SET tipo_lancamento = $3,
           efetivado_em = CASE WHEN $3 = 'efetivo' THEN COALESCE(efetivado_em, now()) ELSE NULL END,
           descricao = $4,
           numero_documento = $5,
           data_competencia = $6,
           data_emissao = $7,
           valor_total = $8,
           status = 'aberto',
           categoria_id = $9,
           centro_custo_id = $10,
           fornecedor_nome_snapshot = $11,
           fornecedor_documento_snapshot = $12,
           atualizado_por = $13
       WHERE empresa_id = $1 AND id = $2
       RETURNING id::text, status, tipo_lancamento`,
      [
        purchase.empresa_id,
        existing.payable.id,
        type,
        `${type === 'previsao' ? 'Previsão' : 'Compra'} ${purchase.numero || purchase.id}`,
        numeroDocumento,
        dateText(purchase.data_competencia) || dateText(purchase.data_compra),
        dateText(purchase.data_compra),
        money(purchase.total),
        purchase.categoria_id,
        purchase.centro_custo_id,
        purchase.fornecedor_nome_snapshot,
        purchase.fornecedor_documento_snapshot,
        actorId,
      ],
    )
    payable = updated.rows[0] as ReceivableRow
    await client.query(
      `UPDATE erp.contas_pagar_parcelas
       SET excluido_em = now(), atualizado_por = $3
       WHERE empresa_id = $1 AND conta_pagar_id = $2 AND excluido_em IS NULL`,
      [purchase.empresa_id, payable.id, actorId],
    )
  } else {
    const created = await client.query(
      `INSERT INTO erp.contas_pagar (
         empresa_id, fornecedor_id, compra_id, descricao, numero_documento,
         data_competencia, data_emissao, valor_total, status, categoria_id,
         centro_custo_id, origem, tipo_lancamento, fornecedor_nome_snapshot,
         fornecedor_documento_snapshot, efetivado_em, criado_por, atualizado_por
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'aberto', $9, $10, 'compra', $11, $12, $13,
         CASE WHEN $11 = 'efetivo' THEN now() ELSE NULL END, $14, $14)
       RETURNING id::text, status, tipo_lancamento`,
      [
        purchase.empresa_id,
        purchase.fornecedor_id,
        purchase.id,
        `${type === 'previsao' ? 'Previsão' : 'Compra'} ${purchase.numero || purchase.id}`,
        numeroDocumento,
        dateText(purchase.data_competencia) || dateText(purchase.data_compra),
        dateText(purchase.data_compra),
        money(purchase.total),
        purchase.categoria_id,
        purchase.centro_custo_id,
        type,
        purchase.fornecedor_nome_snapshot,
        purchase.fornecedor_documento_snapshot,
        actorId,
      ],
    )
    payable = created.rows[0] as ReceivableRow
  }

  const createdInstallments: InstallmentRow[] = []
  for (const installment of installments) {
    const result = await client.query(
      `INSERT INTO erp.contas_pagar_parcelas (
         empresa_id, conta_pagar_id, numero_parcela, descricao, data_vencimento,
         data_pagamento_previsto, valor, valor_bruto, valor_liquido, valor_pago,
         status, conta_financeira_id, metodo_pagamento_id, observacoes, parcela_prevista_id, criado_por, atualizado_por
       )
       VALUES ($1, $2, $3, $4, $5, $5, $6, $6, $6, 0, 'aberto', $7, $8, $9, $10, $11, $11)
       RETURNING id::text, numero_parcela, valor, status`,
      [
        purchase.empresa_id,
        payable.id,
        installment.numeroParcela,
        installment.descricao,
        installment.dataVencimento,
        installment.valor,
        installment.contaFinanceiraId || purchase.conta_financeira_id,
        installment.metodoPagamentoId || purchase.metodo_pagamento_id,
        installment.observacoes,
        // A previsão do pedido ainda pode mudar: só a conta efetiva prende a parcela combinada.
        type === 'efetivo' ? installment.commercialForecastId : null,
        actorId,
      ],
    )
    createdInstallments.push(result.rows[0] as InstallmentRow)
  }

  await client.query(
    `INSERT INTO erp.contas_pagar_eventos (empresa_id, conta_pagar_id, evento, dados, criado_por)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [purchase.empresa_id, payable.id, type === 'efetivo' ? 'efetivada' : 'previsao_criada', JSON.stringify({ compra_id: purchase.id }), actorId],
  )
  return { payable, installments: createdInstallments }
}
/** CP-14: o pedido que deixa de gerar financeiro perde a previsão. */
async function dropPurchaseForecast(client: Pick<SQLClient, 'query'>, tenantId: number, purchaseId: string | number, actorId: number) {
  const { rows } = await client.query(`UPDATE erp.contas_pagar SET excluido_em = now(), atualizado_por = $3
    WHERE empresa_id = $1 AND compra_id = $2 AND tipo_lancamento = 'previsao' AND excluido_em IS NULL RETURNING id`, [tenantId, purchaseId, actorId])
  for (const row of rows) await client.query(`UPDATE erp.contas_pagar_parcelas SET excluido_em = now(), atualizado_por = $3
    WHERE empresa_id = $1 AND conta_pagar_id = $2 AND excluido_em IS NULL`, [tenantId, row.id, actorId])
}
/** A compra ficou efetiva: a previsão do pedido vira conta a pagar; sem conta nenhuma, ela é criada. */
export async function ensureEffectivePayable(client: Pick<SQLClient, 'query'>, purchase: PurchaseRow, actorId: number) {
  if (!purchase.gera_financeiro) return
  const existing = await fetchPayableForPurchase(client, Number(purchase.empresa_id), purchase.id)
  if (existing?.payable.tipo_lancamento !== 'efetivo') await createOrUpdatePurchasePayable(client, purchase, actorId, 'efetivo')
}
async function fetchPayableForPurchase(
  client: Pick<SQLClient, 'query'>,
  tenantId: number,
  purchaseId: string | number,
) {
  const payableResult = await client.query(
    `SELECT id::text, status, tipo_lancamento
     FROM erp.contas_pagar
     WHERE empresa_id = $1
       AND compra_id = $2
       AND excluido_em IS NULL
     LIMIT 1`,
    [tenantId, purchaseId],
  )
  const payable = payableResult.rows[0] as ReceivableRow | undefined
  if (!payable) return null

  const installmentsResult = await client.query(
    `SELECT id::text, numero_parcela, valor, status
     FROM erp.contas_pagar_parcelas
     WHERE empresa_id = $1
       AND conta_pagar_id = $2
       AND excluido_em IS NULL
     ORDER BY numero_parcela ASC, id ASC`,
    [tenantId, payable.id],
  )

  return {
    payable,
    installments: installmentsResult.rows as InstallmentRow[],
  }
}
function mapConfirmPurchaseResult(
  purchase: PurchaseRow,
  payable: ReceivableRow | null,
  installments: InstallmentRow[],
): ConfirmErpPurchaseResult {
  return {
    purchase: {
      id: String(purchase.id),
      status: String(purchase.status),
    },
    payable: payable
      ? {
          id: String(payable.id),
          status: String(payable.status),
        }
      : null,
    installments: installments.map((installment) => ({
      id: String(installment.id),
      numero_parcela: Number(installment.numero_parcela),
      valor: Number(installment.valor),
      status: String(installment.status),
    })),
  }
}
export async function listErpPurchaseCatalogs(tenantId: number) {
  const [suppliers, products, services, categories, costCenters, financialAccounts, paymentMethods, operationNatures, locations, purchaseCandidates] = await Promise.all([
    runQuery(`SELECT id::text, nome, documento FROM erp.entidades WHERE empresa_id = $1 AND eh_fornecedor = true AND ativo = true AND excluido_em IS NULL ORDER BY nome LIMIT 50`, [tenantId]),
    runQuery(`SELECT id::text, nome, COALESCE(sku, codigo, '') AS codigo, COALESCE(unidade_medida, 'UN') AS unidade, custo AS valor_padrao, (SELECT coalesce(json_agg(c.unidade_origem ORDER BY c.unidade_origem), '[]'::json) FROM erp.conversoes_unidades_produto c WHERE c.empresa_id = produtos.empresa_id AND c.produto_id = produtos.id AND c.ativo AND c.excluido_em IS NULL AND lower(c.unidade_destino) = lower(coalesce(nullif(trim(produtos.unidade_medida), ''), 'UN'))) AS unidades_compra FROM erp.produtos WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL AND formato <> 'com_variacoes' ORDER BY nome LIMIT 50`, [tenantId]),
    runQuery(`SELECT id::text, nome, COALESCE(codigo, '') AS codigo, 'UN'::text AS unidade, custo AS valor_padrao FROM erp.servicos WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL ORDER BY nome LIMIT 50`, [tenantId]),
    runQuery(`SELECT categorias.id::text, COALESCE(pai.nome || ' › ', '') || categorias.nome AS nome FROM erp.categorias categorias LEFT JOIN erp.categorias pai ON pai.empresa_id = categorias.empresa_id AND pai.id = categorias.categoria_pai_id WHERE categorias.empresa_id = $1 AND categorias.tipo = 'despesa' AND categorias.ativo = true AND categorias.excluido_em IS NULL AND ${FINANCIAL_CATEGORY_LEAF_SQL} ORDER BY 2`, [tenantId]),
    runQuery(`SELECT id::text, nome FROM erp.centros_custo WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL ORDER BY nome`, [tenantId]),
    runQuery(`SELECT id::text, nome, tipo, padrao FROM erp.contas_financeiras WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL ORDER BY padrao DESC, nome`, [tenantId]),
    runQuery(`SELECT id::text, nome, tipo FROM erp.metodos_pagamento WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL ORDER BY nome`, [tenantId]),
    runQuery(`SELECT id::text, nome, codigo, atualiza_estoque, gera_financeiro_padrao FROM erp.naturezas_operacao_compra WHERE empresa_id = $1 AND ativo = true AND excluido_em IS NULL ORDER BY nome`, [tenantId]),
    runQuery(`SELECT id::text, nome, codigo, padrao FROM erp.locais_estoque WHERE empresa_id = $1 AND ativo = true AND permite_compra = true AND excluido_em IS NULL ORDER BY padrao DESC, nome`, [tenantId]),
    runQuery(`SELECT compras.id::text, compras.numero, compras.total, entidades.nome AS fornecedor
      FROM erp.compras AS compras
      JOIN erp.entidades AS entidades ON entidades.empresa_id = compras.empresa_id AND entidades.id = compras.fornecedor_id
      WHERE compras.empresa_id = $1 AND compras.tipo_movimento <> 'cancelada' AND compras.excluido_em IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM erp.notas_fiscais AS notas
          WHERE notas.empresa_id = compras.empresa_id AND notas.compra_id = compras.id AND notas.excluido_em IS NULL
        )
      ORDER BY compras.data_compra DESC, compras.id DESC LIMIT 200`, [tenantId]),
  ])

  return { suppliers, products, services, categories, costCenters, financialAccounts, paymentMethods, operationNatures, locations, purchaseCandidates }
}
export async function listErpPurchaseInvoices(tenantId: number) {
  const rows = await runQuery<Record<string, unknown>>(
    `SELECT
       notas.id::text,
       notas.chave_acesso,
       notas.numero,
       notas.serie,
       notas.status,
       notas.valor_total,
       notas.emitida_em,
       notas.compra_id::text,
       entidades.nome AS fornecedor,
       compras.numero AS compra_numero
     FROM erp.notas_fiscais AS notas
     JOIN erp.entidades AS entidades
       ON entidades.empresa_id = notas.empresa_id AND entidades.id = notas.entidade_id
     LEFT JOIN erp.compras AS compras
       ON compras.empresa_id = notas.empresa_id AND compras.id = notas.compra_id
     WHERE notas.empresa_id = $1
       AND notas.direcao = 'entrada'
       AND notas.excluido_em IS NULL
     ORDER BY notas.emitida_em DESC NULLS LAST, notas.id DESC
     LIMIT 300`,
    [tenantId],
  )
  return rows.map((row) => ({
    id: String(row.id),
    chave_acesso: String(row.chave_acesso || ''),
    numero: String(row.numero || ''),
    serie: String(row.serie || ''),
    fornecedor: String(row.fornecedor || ''),
    valor_total: Number(row.valor_total || 0),
    emitida_em: row.emitida_em ? new Date(String(row.emitida_em)).toISOString() : '',
    status: String(row.status || ''),
    compra_id: String(row.compra_id || ''),
    compra_numero: String(row.compra_numero || ''),
  }))
}
export async function getErpPurchaseDetails(tenantId: number, idValue: string | number) {
  const id = numericId(idValue, 'Compra')
  const [purchases, items, installments, events, invoices] = await Promise.all([
    runQuery<Record<string, unknown>>(
      `SELECT compras.*, entidades.nome AS fornecedor_nome, entidades.documento AS fornecedor_documento
       FROM erp.compras JOIN erp.entidades
         ON entidades.empresa_id = compras.empresa_id AND entidades.id = compras.fornecedor_id
       WHERE compras.empresa_id = $1 AND compras.id = $2 AND compras.excluido_em IS NULL`, [tenantId, id],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT itens.id::text, CASE WHEN itens.produto_id IS NOT NULL THEN 'produto' ELSE 'servico' END AS tipo,
         COALESCE(itens.produto_id, itens.servico_id)::text AS item_id, itens.descricao, itens.detalhes,
         itens.unidade, itens.quantidade, itens.quantidade_recebida, itens.local_estoque_id::text,
         itens.valor_unitario, itens.valor_desconto, itens.total, COALESCE(produtos.controla_estoque, false) AS controla_estoque,
         COALESCE(produtos.controla_lote, false) AS controla_lote, COALESCE(produtos.controla_serie, false) AS controla_serie
       FROM erp.compras_itens itens
       LEFT JOIN erp.produtos produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
       WHERE itens.empresa_id = $1 AND itens.compra_id = $2
         AND itens.excluido_em IS NULL ORDER BY itens.id`, [tenantId, id],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT id::text, numero_parcela, descricao, data_vencimento, valor, observacoes,
         conta_financeira_id::text, metodo_pagamento_id::text
       FROM erp.compras_parcelas_previstas WHERE empresa_id = $1 AND compra_id = $2
         AND excluido_em IS NULL ORDER BY numero_parcela`, [tenantId, id],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT evento, dados, criado_em FROM erp.compras_eventos
       WHERE empresa_id = $1 AND compra_id = $2 ORDER BY criado_em DESC`, [tenantId, id],
    ),
    runQuery<Record<string, unknown>>(
      `SELECT id::text, numero, serie, chave_acesso, status, valor_total, emitida_em
       FROM erp.notas_fiscais WHERE empresa_id = $1 AND compra_id = $2 AND excluido_em IS NULL
       ORDER BY criado_em DESC`, [tenantId, id],
    ),
  ])
  if (!purchases[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Compra não encontrada.')
  return { purchase: purchases[0], items, installments, events, invoices }
}
/** O que veio escrito no documento, antes da conversão para a unidade de estoque. */
function conversionNote(unidade: string | null, quantidade: unknown, line: PurchaseLine) {
  return { unidade_original: unidade, quantidade_original: Number(quantidade), fator_conversao: line.fator }
}
export async function importErpPurchaseInvoice(input: {
  tenantId: number
  actorId: number
  values: Record<string, unknown>
}) {
  return withTransaction(async (client) => {
    const parsedNfe = parseNfeXml(input.values.xml)
    const values = { ...input.values, ...parsedNfe }
    const key = parsedNfe.chave_acesso
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`erp:nfe-entrada:${input.tenantId}:${key}`])
    const supplierData = jsonObject(values.fornecedor) as Record<string, unknown>
    const supplierName = optionalText(supplierData.nome)
    const supplierDocument = limparDocumento(supplierData.documento)
    if (!supplierName || !supplierDocument) throw new ErpDomainError('VALIDATION_ERROR', 'Fornecedor da NF-e inválido.')
    const total = money(values.valor_total)
    const issueDate = dateText(values.data_emissao) || erpToday()
    const recipientDocument = limparDocumento(values.destinatario_documento)
    if (!recipientDocument) throw new ErpDomainError('VALIDATION_ERROR', 'Destinatario da NF-e não identificado.')

    const fiscalConfig = await client.query(
      `SELECT upper(regexp_replace(cnpj, '[^0-9A-Za-z]', '', 'g')) AS cnpj
       FROM erp.fiscal_issuer_for_operations($1,$2) AS config(empresa_id,id,cnpj,inscricao_estadual,endereco_codigo_municipio)
       WHERE empresa_id = $1
       ORDER BY id LIMIT 1`,
      [input.tenantId, parsedNfe.ambiente || 'producao'],
    )
    const configuredDocument = text(fiscalConfig.rows[0]?.cnpj)
    if (!configuredDocument) {
      throw new ErpDomainError('VALIDATION_ERROR', 'Configure o CNPJ da empresa antes de importar NF-e de entrada.')
    }
    if (configuredDocument !== recipientDocument) {
      throw new ErpDomainError('VALIDATION_ERROR', 'A NF-e não foi emitida para o CNPJ configurado neste tenant.')
    }

    const existingResult = await client.query(
      `SELECT notas.id::text, notas.compra_id::text, notas.status, notas.chave_acesso, compras.numero AS compra_numero, compras.status AS compra_status,
         EXISTS (SELECT 1 FROM erp.notas_fiscais AS devolucao WHERE devolucao.empresa_id = notas.empresa_id AND devolucao.compra_id = notas.compra_id
           AND devolucao.direcao = 'saida' AND devolucao.excluido_em IS NULL AND devolucao.status NOT IN ('cancelada', 'falha', 'denegada')) AS tem_nota_devolucao
       FROM erp.notas_fiscais AS notas LEFT JOIN erp.compras AS compras ON compras.empresa_id = notas.empresa_id AND compras.id = notas.compra_id
       WHERE notas.empresa_id = $1 AND notas.chave_acesso = $2 AND notas.direcao = 'entrada' AND notas.excluido_em IS NULL
       LIMIT 1`,
      [input.tenantId, key],
    )
    const existing = existingResult.rows[0] as { id: string; compra_id: string | null; status: string; chave_acesso: string; compra_numero: string | null; compra_status: string | null; tem_nota_devolucao: boolean } | undefined
    const generatePurchase = booleanValue(input.values.gerar_compra ?? true)
    // CP-61: a nota guardada sem compra, ou cuja compra foi cancelada, pode virar uma compra nova. Com NF-e de devolução emitida, não.
    const relink = Boolean(existing && generatePurchase && existing.status !== 'cancelada' && !existing.tem_nota_devolucao && (!existing.compra_id || existing.compra_status === 'cancelada'))
    if (existing && !relink) return { invoice: { id: existing.id, compra_id: existing.compra_id, status: existing.status }, reused: true }

    let supplierResult = await client.query(
      `SELECT id, nome, documento, eh_fornecedor, ativo FROM erp.entidades
       WHERE empresa_id = $1 AND upper(regexp_replace(COALESCE(documento, ''), '[^0-9A-Za-z]', '', 'g')) = $2
         AND excluido_em IS NULL LIMIT 1`,
      [input.tenantId, supplierDocument],
    )
    if (!supplierResult.rows[0]) {
      supplierResult = await client.query(
        `INSERT INTO erp.entidades (
           empresa_id, tipo_pessoa, nome, documento, eh_cliente, eh_fornecedor,
           ativo, criado_por, atualizado_por, metadata
         ) VALUES ($1, 'juridica', $2, $3, false, true, true, $4, $4, $5::jsonb)
         RETURNING id, nome, documento, ativo`,
        [input.tenantId, supplierName, supplierDocument, input.actorId, JSON.stringify({ origem: 'xml_nfe' })],
      )
    } else if (parsedNfe.finalidade !== 'devolucao' && !Boolean((supplierResult.rows[0] as Record<string, unknown>).eh_fornecedor)) { // quem devolve é cliente
      await client.query(
        `UPDATE erp.entidades SET eh_fornecedor = true, atualizado_por = $3 WHERE empresa_id = $1 AND id = $2`,
        [input.tenantId, supplierResult.rows[0].id, input.actorId],
      )
    }
    const supplier = supplierResult.rows[0]

    const items = Array.isArray(values.itens) ? values.itens as Record<string, unknown>[] : []
    if (items.length === 0) throw new ErpDomainError('VALIDATION_ERROR', 'A NF-e não possui itens válidos.')
    const generateFinancial = booleanValue(input.values.gera_financeiro ?? true)
    if (generatePurchase) exigirRegra(validarNotaDeCompra(parsedNfe)) // CP-57
    const requestedNature = optionalNumericId(input.values.natureza_operacao_id)
    const warnings: string[] = []
    if (relink && existing?.compra_id) warnings.push(`Esta nota já tinha virado a compra ${existing.compra_numero || existing.compra_id}, que foi cancelada ou devolvida. Uma compra nova foi criada.`)
    // CP-62: o desconto de cada item fica no item; no cabeçalho, só o que sobrar. Se a nota vale menos que a conta (ICMS
    // desonerado), a diferença também é desconto; se vale mais (IPI, ST, seguro, despesas), é imposto ou despesa a mais.
    const cents = (value: number) => Math.round(value * 100) / 100
    const itemDiscount = (item: Record<string, unknown>) => Math.min(money(item.desconto), money(item.valor_total))
    const itemsSubtotal = cents(items.reduce((sum, item) => sum + money(item.valor_total) - itemDiscount(item), 0))
    const remainingDiscount = Math.max(0, cents(money(values.desconto) - items.reduce((sum, item) => sum + itemDiscount(item), 0)))
    const difference = cents(total - itemsSubtotal + remainingDiscount - money(values.frete))
    const additionalTaxes = Math.max(0, difference)
    const headerDiscount = cents(remainingDiscount + Math.max(0, -difference))
    if (generatePurchase) exigirRegra(validarCadastroAtivo({ tipo: 'fornecedor', nome: String(supplier.nome), ativo: supplier.ativo !== false })) // CP-15
    const lots = new Map<number, Array<{ lote: string; quantidade: number; validade: string | null }>>()
    let purchase: PurchaseRow | null = null

    if (generatePurchase) {
      const requestedPurchaseId = optionalNumericId(input.values.compra_id)
      if (requestedPurchaseId) {
        const existingPurchase = await client.query(
          `SELECT compras.*
           FROM erp.compras AS compras
           WHERE compras.empresa_id = $1 AND compras.id = $2
             AND compras.fornecedor_id = $3 AND compras.total = $4
             AND compras.tipo_movimento <> 'cancelada' AND compras.excluido_em IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM erp.notas_fiscais AS notas
               WHERE notas.empresa_id = compras.empresa_id AND notas.compra_id = compras.id AND notas.excluido_em IS NULL
             )
           FOR UPDATE`,
          [input.tenantId, requestedPurchaseId, supplier.id, total],
        )
        purchase = existingPurchase.rows[0] as PurchaseRow | undefined || null
        if (!purchase) throw new ErpDomainError('VALIDATION_ERROR', 'A compra escolhida não pertence ao fornecedor ou possui total diferente da NF-e.')
        // A compra digitada pode trazer o desconto no item ou no cabeçalho.
        if (![money(values.valor_produtos), itemsSubtotal].some(subtotal => Math.abs(money(purchase!.subtotal) - subtotal) <= 0.02)) {
          throw new ErpDomainError('VALIDATION_ERROR', 'O subtotal da compra escolhida não confere com os produtos da NF-e.')
        }
      }

      if (!purchase) {
        // O vencimento informado por quem importa vale no lugar das duplicatas.
        const dueDate = dateText(input.values.data_vencimento)
        const { parcelas: installments, aviso } = parcelasDaNota(dueDate ? { duplicatas: [], total, emissao: dueDate } : { duplicatas: parsedNfe.duplicatas, total, emissao: issueDate }) // CP-56
        if (aviso && generateFinancial) warnings.push(aviso)
        const purchaseResult = await client.query(
          `INSERT INTO erp.compras (
             empresa_id, fornecedor_id, numero, data_compra, data_competencia,
             status, tipo_compra, tipo_movimento, origem, fornecedor_nome_snapshot,
             fornecedor_documento_snapshot, categoria_id, natureza_operacao_id,
             subtotal, desconto, frete, impostos_adicionais, total, gera_financeiro, condicao_pagamento,
             confirmada_em, recebida_em, criado_por, atualizado_por
           ) VALUES ($1, $2, $3, $4, $4, 'recebida', 'produto', 'compra', 'xml', $5, $6,
             $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, now(), now(), $16, $16)
           RETURNING *`,
          [
            // CP-58: fornecedores diferentes repetem números; a compra tem o número dela e guarda o da nota na referência.
            input.tenantId, supplier.id, await nextDocumentNumber(client, input.tenantId, 'compra', issueDate),
            issueDate, supplier.nome, supplier.documento, optionalNumericId(input.values.categoria_id),
            optionalNumericId(input.values.natureza_operacao_id), itemsSubtotal,
            headerDiscount, money(values.frete), additionalTaxes, total, generateFinancial,
            JSON.stringify({ parcelas: installments.map((item, index) => ({ numero_parcela: index + 1, descricao: `Parcela ${index + 1}`, data_vencimento: item.vencimento, valor: item.valor })) }),
            input.actorId,
          ],
        )
        purchase = purchaseResult.rows[0] as PurchaseRow

        for (const rawItem of items) {
          const code = optionalText(rawItem.codigo)
          const description = optionalText(rawItem.descricao) || 'Item importado da NF-e'
          const gtin = text(rawItem.gtin)
          let productResult = await client.query(
            `SELECT produtos.id, produtos.nome, produtos.unidade_medida, produtos.ativo, produtos.controla_lote
             FROM erp.fornecedores_produtos AS vinculos
             JOIN erp.produtos AS produtos
               ON produtos.empresa_id = vinculos.empresa_id AND produtos.id = vinculos.produto_id
             WHERE vinculos.empresa_id = $1 AND vinculos.fornecedor_id = $2
               AND lower(vinculos.codigo_fornecedor) = lower($3)
               AND vinculos.ativo = true AND vinculos.excluido_em IS NULL
               AND produtos.excluido_em IS NULL
             LIMIT 1`,
            [input.tenantId, supplier.id, code],
          )
          // CP-53: antes de criar, procura o produto já cadastrado pelo código de barras e depois pelo nome. Só vale se um único bater.
          for (const [condition, value] of [["regexp_replace(coalesce(codigo_barras, ''), '\\D', '', 'g') = $2", gtin.length >= 8 ? gtin : ''],
            ["lower(regexp_replace(trim(nome), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($2), '\\s+', ' ', 'g'))", description]]) {
            if (productResult.rows[0] || !value) continue
            const found = await client.query(`SELECT id, nome, unidade_medida, controla_lote FROM erp.produtos WHERE empresa_id = $1 AND ${condition}
              AND ativo AND excluido_em IS NULL AND formato <> 'com_variacoes' LIMIT 2`, [input.tenantId, value])
            if (found.rows.length === 1) productResult = found
          }
          if (!productResult.rows[0]) {
            warnings.push(`Produto novo no cadastro: ${description}.`)
            productResult = await client.query(
              `INSERT INTO erp.produtos (
                 empresa_id, nome, codigo, sku, unidade_medida, ncm, custo, preco_venda,
                 ativo, criado_por, atualizado_por, metadata
               ) VALUES ($1, $2, NULL, $3, $4, $5, $6, $6, true, $7, $7, $8::jsonb)
               RETURNING id, nome, unidade_medida`,
              [input.tenantId, description, `FORN-${supplier.id}-${code || key.slice(-8)}`, optionalText(rawItem.unidade) || 'UN', optionalText(rawItem.ncm), money(rawItem.valor_unitario), input.actorId, JSON.stringify({ origem: 'xml_nfe' })],
            )
          }
          const product = productResult.rows[0]
          exigirRegra(validarCadastroAtivo({ tipo: 'produto', nome: String(product.nome), ativo: product.ativo !== false })) // CP-15
          const itemTotal = cents(money(rawItem.valor_total) - itemDiscount(rawItem))
          const noteUnit = optionalText(rawItem.unidade) || 'UN'
          const line = await toStockUnit(client, input.tenantId, { produtoId: Number(product.id), unidade: noteUnit, exigir: true,
            quantidade: Number(rawItem.quantidade || 1), valorUnitario: Number(rawItem.valor_unitario || 0), bruto: money(rawItem.valor_total), total: itemTotal })
          const netCost = Number((itemTotal / line.quantidade).toFixed(4))
          // Um produto tem um vínculo por fornecedor. Se ele já tem outro código lá, só o último custo muda.
          const linked = code ? await client.query(`UPDATE erp.fornecedores_produtos SET ultimo_custo = $4, ultima_compra_em = $5, atualizado_por = $6
            WHERE empresa_id = $1 AND fornecedor_id = $2 AND produto_id = $3 AND ativo AND excluido_em IS NULL AND lower(codigo_fornecedor) <> lower($7) RETURNING id`,
            [input.tenantId, supplier.id, product.id, netCost, issueDate, input.actorId, code]) : null
          if (code && !linked?.rows[0]) {
            await client.query(
              `INSERT INTO erp.fornecedores_produtos (
                 empresa_id, fornecedor_id, produto_id, codigo_fornecedor,
                 descricao_fornecedor, unidade_fornecedor, ultimo_custo, ultima_compra_em,
                 criado_por, atualizado_por
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
               ON CONFLICT (empresa_id, fornecedor_id, lower(codigo_fornecedor))
                 WHERE excluido_em IS NULL
               DO UPDATE SET produto_id = EXCLUDED.produto_id,
                 descricao_fornecedor = EXCLUDED.descricao_fornecedor,
                 unidade_fornecedor = EXCLUDED.unidade_fornecedor,
                 ultimo_custo = EXCLUDED.ultimo_custo,
                 ultima_compra_em = EXCLUDED.ultima_compra_em,
                 ativo = true,
                 atualizado_por = EXCLUDED.atualizado_por`,
              [input.tenantId, supplier.id, product.id, code, description, noteUnit, netCost, issueDate, input.actorId],
            )
          }
          const itemResult = await client.query(
            `INSERT INTO erp.compras_itens (
               empresa_id, compra_id, produto_id, descricao, unidade, quantidade,
               valor_unitario, valor_desconto, valor_bruto, valor_liquido, total, item_codigo_snapshot,
               item_descricao_snapshot, item_unidade_snapshot, criado_por, atualizado_por,
               metadata
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $12, $13, $8, $8, $9, $4, $5, $10, $10, $11::jsonb) RETURNING id`,
            [input.tenantId, purchase.id, product.id, description, line.unidade, line.quantidade, line.valorUnitario, itemTotal, code, input.actorId,
              JSON.stringify({ ncm: rawItem.ncm, cfop: rawItem.cfop, ...(line.fator !== 1 ? conversionNote(noteUnit, rawItem.quantidade, line) : {}) }), line.valorDesconto, line.valorBruto],
          )
          // Os lotes da nota só servem se explicam a quantidade inteira do item; senão, ele espera o recebimento (CP-23).
          const noteLots = (rawItem.lotes ?? []) as Array<{ lote: string; quantidade: number; validade: string }>
          if (product.controla_lote && noteLots.length && noteLots.every(lot => lot.lote && lot.lote.length <= 60 && lot.quantidade > 0)
            && Math.abs(noteLots.reduce((sum, lot) => sum + lot.quantidade, 0) - Number(rawItem.quantidade)) < 0.0005) {
            let left = line.quantidade
            lots.set(Number(itemResult.rows[0].id), noteLots.map((lot, index) => {
              const quantidade = Number((index === noteLots.length - 1 ? left : lot.quantidade * line.fator).toFixed(4))
              left -= quantidade
              return { lote: lot.lote, quantidade, validade: lot.validade || null }
            }))
          }
        }
        for (const [index, installment] of installments.entries()) await client.query(
          `INSERT INTO erp.compras_parcelas_previstas (
             empresa_id, compra_id, numero_parcela, descricao, data_vencimento, valor, criado_por, atualizado_por
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [input.tenantId, purchase.id, index + 1, `Parcela ${index + 1}`, installment.vencimento, installment.valor, input.actorId],
        )
      } else {
        // A natureza escolhida na importação vale para a compra. A situação sai do que entrou no estoque, logo abaixo.
        // A origem não muda: o banco isenta da aprovação a compra criada pela nota, e esta foi digitada (CP-59).
        const updatedPurchase = await client.query(
          `UPDATE erp.compras SET tipo_movimento = 'compra', status = CASE WHEN status = 'rascunho' THEN 'confirmada' ELSE status END,
             natureza_operacao_id = COALESCE($5, natureza_operacao_id), confirmada_em = COALESCE(confirmada_em, now()),
             gera_financeiro = $3 OR EXISTS (SELECT 1 FROM erp.contas_pagar c WHERE c.empresa_id = compras.empresa_id AND c.compra_id = compras.id AND c.tipo_lancamento = 'efetivo' AND c.status <> 'cancelado' AND c.excluido_em IS NULL),
             versao = versao + 1, atualizado_por = $4
           WHERE empresa_id = $1 AND id = $2 RETURNING *`,
          [input.tenantId, purchase.id, generateFinancial, input.actorId, requestedNature],
        )
        purchase = updatedPurchase.rows[0] as PurchaseRow
      }

      if (purchase) {
        await client.query(`UPDATE erp.compras SET codigo_referencia=COALESCE(nullif(codigo_referencia,''),$4), local_estoque_id=COALESCE(local_estoque_id,$3),
          atualiza_estoque=COALESCE((SELECT n.atualiza_estoque FROM erp.naturezas_operacao_compra n
            WHERE n.empresa_id=$1 AND n.id=compras.natureza_operacao_id),atualiza_estoque)
          WHERE empresa_id=$1 AND id=$2`, [input.tenantId,purchase.id,optionalNumericId(input.values.local_estoque_id),optionalText(values.numero)])
        await receiveStockForPurchase(client, {tenantId:input.tenantId,actorId:input.actorId,purchaseId:Number(purchase.id),lotes:lots})
        // CP-55: sem natureza, ninguém disse se a mercadoria entra no estoque: a compra espera o recebimento, com aviso, em vez de virar "recebida".
        const stock = (await client.query(
          `SELECT c.natureza_operacao_id, c.atualiza_estoque, count(*) FILTER (WHERE p.controla_estoque AND i.quantidade_recebida < i.quantidade)::int AS pendentes,
             string_agg(DISTINCT p.nome, ', ') FILTER (WHERE p.controla_estoque AND (p.controla_lote OR p.controla_serie) AND i.quantidade_recebida < i.quantidade) AS rastreados, coalesce(sum(i.quantidade_recebida), 0)::float AS recebido
           FROM erp.compras c JOIN erp.compras_itens i ON i.empresa_id = c.empresa_id AND i.compra_id = c.id AND i.excluido_em IS NULL
           LEFT JOIN erp.produtos p ON p.empresa_id = i.empresa_id AND p.id = i.produto_id
           WHERE c.empresa_id = $1 AND c.id = $2 GROUP BY c.natureza_operacao_id, c.atualiza_estoque`, [input.tenantId, purchase.id])).rows[0]
        const waiting = Number(stock?.pendentes) > 0 && (!stock.natureza_operacao_id || Boolean(stock.atualiza_estoque) || Number(stock.recebido) > 0)
        purchase = (await client.query(
          `UPDATE erp.compras SET status = $3, recebida_em = CASE WHEN $3 = 'recebida' THEN COALESCE(recebida_em, now()) END, atualizado_por = $4
           WHERE empresa_id = $1 AND id = $2 RETURNING *`,
          [input.tenantId, purchase.id, !waiting ? 'recebida' : Number(stock.recebido) > 0 ? 'parcialmente_recebida' : 'confirmada', input.actorId])).rows[0] as PurchaseRow
        if (waiting && stock.natureza_operacao_id && stock.atualiza_estoque && stock.rastreados) warnings.unshift(`Falta informar o lote ou o número de série de ${stock.rastreados}. Abra a compra e use Registrar recebimento para dar entrada no estoque.`)
        else if (waiting) warnings.unshift('A mercadoria ainda não entrou no estoque. Abra a compra e use Receber quando ela chegar.')
        else if (Number(stock?.pendentes) > 0) warnings.unshift('A natureza da operação escolhida não movimenta estoque: a mercadoria desta nota não entrou no saldo.')
      }
      const imported = purchase
      // A conta a pagar que a compra já tinha fica como está, com as parcelas e os pagamentos dela.
      const payable = imported ? await fetchPayableForPurchase(client, input.tenantId, imported.id) : null
      if (generateFinancial && imported && payable?.payable.tipo_lancamento !== 'efetivo') await runErpSystemEffects(client, 'erp.compras.gerenciar', () => createOrUpdatePurchasePayable(client, imported, input.actorId, 'efetivo', optionalText(values.numero) || imported.numero))
      else if (!generateFinancial && imported && payable?.payable.tipo_lancamento === 'previsao') await runErpSystemEffects(client, 'erp.compras.gerenciar', () => dropPurchaseForecast(client, input.tenantId, imported.id, input.actorId))
    }

    if (relink && existing && purchase) {
      // A nota já está guardada: muda só a compra dela. A compra antiga lembra qual era a nota, para a NF-e de devolução.
      const linked = await client.query(`UPDATE erp.notas_fiscais SET compra_id = $3, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2
        RETURNING id::text, compra_id::text, status, chave_acesso`, [input.tenantId, existing.id, purchase.id, input.actorId])
      if (existing.compra_id) await client.query(`UPDATE erp.compras SET metadata = metadata || jsonb_build_object('nota_religada', $3::jsonb), atualizado_por = $4 WHERE empresa_id = $1 AND id = $2`,
        [input.tenantId, existing.compra_id, JSON.stringify({ nota_id: Number(existing.id), compra_id: Number(purchase.id) }), input.actorId])
      return { invoice: linked.rows[0], purchase: { id: String(purchase.id), numero: purchase.numero }, avisos: warnings, reused: false }
    }

    const invoiceResult = await client.query(
      `INSERT INTO erp.notas_fiscais (
         empresa_id, compra_id, entidade_id, tipo, direcao, finalidade, status,
         numero, serie, chave_acesso, protocolo, valor_produtos, valor_total, emitida_em,
         xml_hash, destinatario_documento, codigo_status_sefaz, motivo_status_sefaz,
         payload_enviado, criado_por, atualizado_por, modelo_emissao, ambiente, emitente_snapshot, destinatario_snapshot
       ) VALUES ($1, $2, $3, 'nfe', 'entrada', $20, 'emitida', $4, $5, $6,
         $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $16, 'nfe', $17, $18::jsonb, $19::jsonb)
       RETURNING id::text, compra_id::text, status, chave_acesso`,
      [input.tenantId, purchase?.id || null, supplier.id, optionalText(values.numero), optionalText(values.serie), key,
        parsedNfe.protocolo, money(values.valor_produtos), total, issueDate, parsedNfe.xml_hash,
        recipientDocument, parsedNfe.codigo_status_sefaz, parsedNfe.motivo_status_sefaz,
        JSON.stringify({ xml: parsedNfe.xml }), input.actorId, parsedNfe.ambiente ?? null,
        JSON.stringify(parsedNfe.emitente_snapshot), JSON.stringify(parsedNfe.destinatario_snapshot), parsedNfe.finalidade],
    )
    const invoice = invoiceResult.rows[0]

    await client.query(
      `INSERT INTO erp.notas_fiscais_totais (
         empresa_id, nota_fiscal_id, base_icms, valor_icms, base_icms_st, valor_icms_st,
         valor_fcp, valor_fcp_st, valor_ipi, valor_ii, valor_pis, valor_cofins,
         valor_seguro, outras_despesas, desconto, frete, criado_por, atualizado_por
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)`,
      [input.tenantId, invoice.id, parsedNfe.totais.base_icms, parsedNfe.totais.valor_icms,
        parsedNfe.totais.base_icms_st, parsedNfe.totais.valor_icms_st, parsedNfe.totais.valor_fcp,
        parsedNfe.totais.valor_fcp_st, parsedNfe.totais.valor_ipi, parsedNfe.totais.valor_ii,
        parsedNfe.totais.valor_pis, parsedNfe.totais.valor_cofins, parsedNfe.totais.valor_seguro,
        parsedNfe.totais.outras_despesas, money(values.desconto), money(values.frete), input.actorId],
    )

    for (const [itemIndex, rawItem] of items.entries()) {
      const fiscalItem = parsedNfe.itens[itemIndex]
      await client.query(
        `INSERT INTO erp.notas_fiscais_itens (
           empresa_id, nota_fiscal_id, tipo_item, descricao, quantidade, valor_unitario,
           valor_total, ncm, cfop, payload_item, criado_por, atualizado_por, numero_item, codigo_item, unidade, desconto, tributos
         ) VALUES ($1, $2, 'produto', $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $10, $11, $12, $13, $14, $15::jsonb)`,
        [input.tenantId, invoice.id, optionalText(rawItem.descricao) || 'Item NF-e', Number(rawItem.quantidade || 1), money(rawItem.valor_unitario), money(rawItem.valor_total), optionalText(rawItem.ncm), optionalText(rawItem.cfop), JSON.stringify(rawItem), input.actorId,
          fiscalItem.numero_item, fiscalItem.codigo, fiscalItem.unidade, fiscalItem.desconto, JSON.stringify(fiscalItem.tributos)],
      )
    }
    return { invoice, purchase: purchase ? { id: String(purchase.id), numero: purchase.numero } : null, avisos: warnings, reused: false }
  })
}
export async function listPurchaseRecords(input: ListInput): Promise<ErpEntityRecord[]> {
  const params: unknown[] = [input.tenantId]
  const f = input.filters ?? {}
  const movement = optionalText(f.tipo_movimento)
  const movementClause = movement === 'devolucao_fornecedor' ? " AND compras.metadata ?| ARRAY['devolucao_fornecedor','devolucoes_parciais']" : movement ? ` AND compras.tipo_movimento = $${params.push(movement)}` : ''
  // Filtros de cima: período (data da compra), tipo de negociação (compras ou cotações), tipo de compra e responsável.
  const start = dateText(f.data_inicio), end = dateText(f.data_fim)
  const documentType = optionalText(f.tipo_documento)
  const kind = ['produto', 'servico'].includes(text(f.tipo_compra)) ? text(f.tipo_compra) : ''
  const responsible = optionalNumericId(f.responsavel_id)
  const above = [
    appendSearch(params, input.query),
    start ? ` AND data_compra >= $${params.push(start)}` : '',
    end ? ` AND data_compra <= $${params.push(end)}` : '',
    documentType === 'cotacao' ? ` AND tipo_movimento = 'cotacao'` : documentType === 'compra' ? ` AND tipo_movimento <> 'cotacao'` : '',
    kind ? ` AND tipo_compra = $${params.push(kind)}` : '',
    responsible ? ` AND responsavel_id = $${params.push(String(responsible))}` : '',
    valueRangeClause('total', f.faixa_valor, value => `$${params.push(value)}`),
    createdRangeClause('criado_em', f.data_cadastro),
  ].join('')
  const rowFilter = appendRecordStatusFilter(params, input.filters) + listKpiClause('compras', f.kpi)
  const rows = await runQuery<Record<string, unknown>>(
    listWithKpisSql({
      kind: 'compras',
      rowsSql: `
       SELECT
         compras.id::text,
         compras.numero,
         compras.data_compra,
         compras.data_prevista_entrega,
         compras.status,
         compras.versao,
         (compras.metadata ? 'devolucao_fornecedor') AS devolvida,
         coalesce(jsonb_array_length(compras.metadata->'devolucoes_parciais'), 0) AS devolucoes_parciais,
         compras.tipo_compra,
         compras.tipo_movimento,
         compras.responsavel_id::text AS responsavel_id,
         compras.criado_em,
         compras.total,
         compras.gera_financeiro,
         entidades.nome AS fornecedor,
         entidades.id::text AS entidade_id,
         contas.tipo_lancamento,
         COALESCE(resumo.primeiro_item, 'Sem itens') || CASE WHEN resumo.quantidade_itens > 1 THEN ' + ' || (resumo.quantidade_itens - 1)::text || CASE WHEN resumo.quantidade_itens = 2 THEN ' item' ELSE ' itens' END ELSE '' END AS descricao,
         COALESCE(categorias.nome, '') AS categoria,
         (SELECT string_agg(notas.numero, ', ' ORDER BY notas.id) FROM erp.notas_fiscais AS notas
           WHERE notas.empresa_id = compras.empresa_id AND notas.compra_id = compras.id AND notas.excluido_em IS NULL) AS nota_fiscal,
         concat_ws(' ', compras.numero, compras.codigo_referencia, entidades.nome, compras.status, compras.tipo_movimento, resumo.primeiro_item, categorias.nome, CASE WHEN compras.metadata ? 'devolucao_fornecedor' THEN 'Devolvida ao fornecedor' WHEN compras.metadata ? 'devolucoes_parciais' THEN 'Devolvida em parte ao fornecedor' END) AS searchable
       FROM erp.compras AS compras
       JOIN erp.entidades AS entidades
         ON entidades.empresa_id = compras.empresa_id
        AND entidades.id = compras.fornecedor_id
       LEFT JOIN erp.categorias AS categorias ON categorias.empresa_id = compras.empresa_id AND categorias.id = compras.categoria_id
       LEFT JOIN LATERAL (
         SELECT (array_agg(itens.descricao ORDER BY itens.id))[1] AS primeiro_item, count(*)::int AS quantidade_itens
         FROM erp.compras_itens AS itens WHERE itens.empresa_id = compras.empresa_id AND itens.compra_id = compras.id AND itens.excluido_em IS NULL
       ) AS resumo ON true
       LEFT JOIN erp.contas_pagar AS contas
         ON contas.empresa_id = compras.empresa_id
        AND contas.compra_id = compras.id
        AND contas.excluido_em IS NULL
       WHERE compras.empresa_id = $1
         AND compras.excluido_em IS NULL
         ${movementClause}
`,
      columns: 'id, numero, data_compra, data_prevista_entrega, status, tipo_compra, tipo_movimento, total, gera_financeiro, fornecedor, entidade_id, descricao, categoria, tipo_lancamento, versao, devolvida, devolucoes_parciais, nota_fiscal',
      above, rowFilter, order: 'data_compra DESC, id DESC', pagination: appendPagination(params, input),
    }),
    params,
  )

  return rows.map((row) => ({
    id: String(row.id),
    numero: String(row.numero ?? ''),
    fornecedor: String(row.fornecedor ?? ''),
    descricao: String(row.descricao ?? ''),
    categoria: String(row.categoria ?? ''),
    data: dateText(row.data_compra) || '',
    entrega: dateText(row.data_prevista_entrega) || '',
    nota_fiscal: String(row.nota_fiscal ?? ''),
    total: Number(row.total ?? 0),
    tipo_compra: String(row.tipo_compra ?? ''),
    versao: Number(row.versao),
    devolvida: Boolean(row.devolvida),
    devolucoes_parciais: Number(row.devolucoes_parciais ?? 0),
    tipo_movimento: String(row.tipo_movimento ?? ''),
    financeiro: row.gera_financeiro ? (row.tipo_lancamento === 'previsao' ? 'Previsão' : row.tipo_lancamento === 'efetivo' ? 'Efetivo' : 'Ao efetivar') : 'Não gera',
    status: String(row.status ?? ''),
    __total: Number(row.__total ?? 0),
    __vazio: row.id == null,
    ...kpiColumns(row),
  }))
}
export async function confirmErpPurchase(input: IdActionInput): Promise<ConfirmErpPurchaseResult> {
  return withTransaction(async (client) => {
    const purchaseResult = await client.query(
      `SELECT
         id,
         empresa_id,
         fornecedor_id,
         numero,
         data_compra,
         data_competencia,
         status,
         tipo_compra,
         tipo_movimento,
         origem,
         categoria_id,
         centro_custo_id,
         conta_financeira_id,
         metodo_pagamento_id,
         total,
         condicao_pagamento,
         gera_financeiro,
         fornecedor_nome_snapshot,
         fornecedor_documento_snapshot
       FROM erp.compras
       WHERE empresa_id = $1
         AND id = $2
         AND excluido_em IS NULL
       FOR UPDATE`,
      [input.tenantId, input.id],
    )
    const purchase = purchaseResult.rows[0] as PurchaseRow | undefined
    if (!purchase) throw new ErpDomainError('VALIDATION_ERROR', 'Compra não encontrada.')
    return runErpSystemEffects(client, 'erp.compras.gerenciar', () => confirmLockedPurchase(client, input, purchase))
  })
}
/** Efeitos da confirmação sobre a compra já carregada e travada (gera a conta a pagar). */
async function confirmLockedPurchase(client: SQLClient, input: IdActionInput, purchase: PurchaseRow): Promise<ConfirmErpPurchaseResult> {
  exigirRegra(validarConfirmacaoCompra({ cancelada: purchase.status === 'cancelada', temFornecedor: Boolean(purchase.fornecedor_id), total: money(purchase.total) }))

  const itemResult = await client.query(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE itens.produto_id IS NOT NULL AND produtos.controla_estoque)::int AS itens_estoque
     FROM erp.compras_itens itens
     LEFT JOIN erp.produtos produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id
     WHERE itens.empresa_id = $1
       AND itens.compra_id = $2
       AND itens.excluido_em IS NULL`,
    [input.tenantId, purchase.id],
  )
  exigirRegra(validarConfirmacaoCompra({ quantidadeItens: Number(itemResult.rows[0]?.total || 0) }))

  const existingFinancial = await fetchPayableForPurchase(client, input.tenantId, purchase.id)
  if (purchase.tipo_movimento === 'compra' && ['confirmada', 'parcialmente_recebida', 'recebida'].includes(String(purchase.status))
    && (!purchase.gera_financeiro || existingFinancial?.payable.tipo_lancamento === 'efetivo')) {
    return mapConfirmPurchaseResult(purchase, existingFinancial?.payable || null, existingFinancial?.installments || [])
  }

  const purchaseDateText=dateText(purchase.data_compra)
  exigirRegra(validarConfirmacaoCompra({ dataValida: Boolean(purchaseDateText) }))
  const purchaseDate = purchaseDateText as string
  await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'compras', date: purchaseDate })
  if (purchase.gera_financeiro) {
    await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: purchaseDate })
  }

  const updatedPurchaseResult = await client.query(
    `UPDATE erp.compras
     SET status = CASE WHEN $4::int = 0 THEN 'recebida' ELSE 'confirmada' END,
         tipo_movimento = 'compra',
         confirmada_em = COALESCE(confirmada_em, now()),
         recebida_em = CASE WHEN $4::int = 0 THEN COALESCE(recebida_em, now()) ELSE recebida_em END,
         versao = versao + 1,
         atualizado_por = $3
     WHERE empresa_id = $1
       AND id = $2
     RETURNING
       id,
       empresa_id,
       fornecedor_id,
       numero,
       data_compra,
       data_competencia,
       status,
       tipo_compra,
       tipo_movimento,
       origem,
       categoria_id,
       centro_custo_id,
       conta_financeira_id,
       metodo_pagamento_id,
       total,
       condicao_pagamento,
       gera_financeiro,
       fornecedor_nome_snapshot,
       fornecedor_documento_snapshot`,
    [input.tenantId, purchase.id, input.actorId, Number(itemResult.rows[0]?.itens_estoque || 0)],
  )
  const updatedPurchase = updatedPurchaseResult.rows[0] as PurchaseRow
  if (!updatedPurchase.gera_financeiro) {
    await client.query(
      `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
       VALUES ($1, $2, 'confirmada_sem_financeiro', '{}'::jsonb, $3)`,
      [input.tenantId, updatedPurchase.id, input.actorId],
    )
    return mapConfirmPurchaseResult(updatedPurchase, null, [])
  }
  const financial = await createOrUpdatePurchasePayable(client, updatedPurchase, input.actorId, 'efetivo')
  if (!financial) return mapConfirmPurchaseResult(updatedPurchase, null, [])
  await client.query(
    `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
     VALUES ($1, $2, 'confirmada', $3::jsonb, $4)`,
    [input.tenantId, updatedPurchase.id, JSON.stringify({ conta_pagar_id: financial.payable.id }), input.actorId],
  )
  return mapConfirmPurchaseResult(updatedPurchase, financial.payable, financial.installments)
}
/** Cancela a compra (CP-31) ou, com `somenteRestante`, só o que ainda não chegou (CP-32). */
export async function cancelErpPurchase(input: IdActionInput & { somenteRestante?: boolean }) {
  return input.somenteRestante ? cancelPurchaseRemainder(input) : reversePurchase(input)
}
const partialReturns = (metadata: unknown) => ((metadata as Record<string, unknown> | null)?.devolucoes_parciais ?? []) as Array<{ n: number; chave: string; hash: string; valor: number }>
/** Itens de estoque da compra com o que chegou. Serviço e produto sem controle de estoque não entram na entrega nem na devolução de parte. */
async function stockItemsOfPurchase(client: SQLClient, tenantId: number, id: number | string) {
  return (await client.query(`SELECT itens.id, itens.descricao, itens.quantidade, itens.quantidade_recebida FROM erp.compras_itens itens
    JOIN erp.produtos produtos ON produtos.empresa_id = itens.empresa_id AND produtos.id = itens.produto_id AND produtos.controla_estoque
    WHERE itens.empresa_id = $1 AND itens.compra_id = $2 AND itens.excluido_em IS NULL ORDER BY itens.id FOR UPDATE OF itens`, [tenantId, id]))
    .rows.map(item => ({ id: Number(item.id), descricao: String(item.descricao), quantidade: Number(item.quantidade), recebida: Number(item.quantidade_recebida) }))
}
async function cancelPurchaseRemainder(input: IdActionInput) {
  return withTransaction(async client => {
    const purchase = (await client.query('SELECT id, status, data_compra, data_competencia, metadata FROM erp.compras WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE', [input.tenantId, input.id])).rows[0]
    if (!purchase) throw new ErpDomainError('NOT_FOUND', 'Compra não encontrada.', 404)
    exigirRegra(validarCancelamentoRestanteCompra({ situacao: String(purchase.status) }))
    await runErpSystemEffects(client, 'erp.compras.gerenciar', () => travarTituloDoDocumento(client, { tenantId: input.tenantId, tipo: 'compra', id: Number(purchase.id) }))
    for (const businessModule of ['compras', 'financeiro'] as const)
      await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: businessModule, date: dateText(purchase.data_competencia || purchase.data_compra)! })
    return runErpSystemEffects(client, 'erp.compras.gerenciar', async () => {
      const items = await stockItemsOfPurchase(client, input.tenantId, Number(purchase.id))
      const reducao = await reduzirDocumento(client, { tenantId: input.tenantId, actorId: input.actorId, tipo: 'compra', id: Number(purchase.id),
        quantidades: new Map(items.filter(item => item.recebida < item.quantidade).map(item => [item.id, item.recebida])) })
      exigirRegra(validarCancelamentoRestanteCompra({ semSaldoCentavos: reducao.semSaldoCentavos }))
      // A nota que só tem o que chegou pode ficar; a que cobra também o resto precisa sair antes.
      const devolvido = partialReturns(purchase.metadata).reduce((soma, item) => soma + Number(item.valor), 0)
      const note = await client.query(`SELECT 1 FROM erp.notas_fiscais WHERE empresa_id = $1 AND compra_id = $2 AND direcao = 'entrada' AND excluido_em IS NULL
        AND status NOT IN ('cancelada', 'falha') AND valor_total > $3::numeric + 0.01 LIMIT 1`, [input.tenantId, purchase.id, reducao.total + devolvido])
      exigirRegra(validarCancelamentoRestanteCompra({ temNotaAtiva: note.rows.length > 0 }))
      const updated = await client.query(`UPDATE erp.compras SET status = 'recebida', tipo_movimento = 'compra', recebida_em = coalesce(recebida_em, now()), versao = versao + 1, atualizado_por = $3
        WHERE empresa_id = $1 AND id = $2 RETURNING id::text, status, total, versao`, [input.tenantId, purchase.id, input.actorId])
      await ensureEffectivePayable(client, (await client.query('SELECT * FROM erp.compras WHERE empresa_id = $1 AND id = $2', [input.tenantId, purchase.id])).rows[0] as PurchaseRow, input.actorId)
      await client.query(`INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por) VALUES ($1, $2, 'restante_cancelado', $3::jsonb, $4)`,
        [input.tenantId, purchase.id, JSON.stringify(reducao), input.actorId])
      return { ...updated.rows[0], total: Number(updated.rows[0].total), total_anterior: reducao.totalAnterior }
    })
  })
}
/**
 * Devolução ao fornecedor (CP-40). Sem `itens`, volta tudo o que chegou; com `itens`, só a quantidade de cada um. Quando não
 * sobra nada, recebido ou a receber, a compra fica devolvida por inteiro. Compra paga exige o estorno antes.
 */
export async function returnErpPurchase(input: IdActionInput & { expectedVersion: number; motivo: string; idempotencyKey: string; itens?: Array<{ item_id: number; quantidade: number }> }) {
  const motivo = String(input.motivo ?? '').trim()
  if (motivo.length < 3 || motivo.length > 1000 || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw new ErpDomainError('VALIDATION_ERROR', 'Informe a versão atual e um motivo de 3 a 1000 caracteres.', 422)
  const key = requireOperationKey(input.idempotencyKey)
  return withTransaction(async client => {
    const hash = await commercialRequest(client, input.tenantId, 'devolucao_fornecedor', key, { id: String(input.id), expectedVersion: input.expectedVersion, motivo, ...(input.itens ? { itens: input.itens } : {}) })
    const purchase = (await client.query('SELECT id,status,tipo_compra,versao,metadata,data_compra,data_competencia FROM erp.compras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE', [input.tenantId, input.id])).rows[0]
    for (const capability of ['erp.compras.gerenciar', 'erp.financeiro.gerenciar', 'erp.estoque.movimentar']) {
      if (!(await client.query('SELECT shared.has_erp_capability($1::bigint,$2::text) AS ok', [input.tenantId, capability])).rows[0]?.ok)
        throw new ErpDomainError('ACCESS_DENIED', 'A devolução exige permissão de compras, financeiro e movimentação de estoque.', 403)
    }
    if (!purchase) throw new ErpDomainError('NOT_FOUND', 'Compra não encontrada.', 404)
    const previous = ((purchase.metadata || {}) as Record<string, unknown>).devolucao_fornecedor as { chave?: string; hash?: string } | undefined
    if (previous) {
      if (previous.chave !== key) exigirRegra(validarDevolucaoCompra({ jaDevolvida: true }))
      assertOperationReplay(previous.hash, hash)
      return { id: String(input.id), status: 'devolvida', repetido: true }
    }
    const parciais = partialReturns(purchase.metadata)
    const repetida = parciais.find(item => item.chave === key)
    if (repetida) {
      assertOperationReplay(repetida.hash, hash)
      return { id: String(input.id), status: 'devolvida_em_parte', parcial: repetida.n, repetido: true }
    }
    exigirRegra(conferirVersao({ atual: Number(purchase.versao), esperada: input.expectedVersion, documento: 'Esta compra' }))
    exigirRegra(validarDevolucaoCompra({ situacao: String(purchase.status), tipoCompra: String(purchase.tipo_compra) }))
    for (const businessModule of ['compras', 'financeiro'] as const) {
      await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: businessModule, date: erpToday() })
      await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: businessModule, date: dateText(purchase.data_competencia || purchase.data_compra)! })
    }
    await travarTituloDoDocumento(client, { tenantId: input.tenantId, tipo: 'compra', id: Number(input.id) })
    const adjusted = await client.query(`SELECT parcelas.id FROM erp.contas_pagar_parcelas parcelas JOIN erp.contas_pagar contas ON contas.empresa_id=parcelas.empresa_id AND contas.id=parcelas.conta_pagar_id ${financialCompositionSql('pagar')} WHERE contas.empresa_id=$1 AND contas.compra_id=$2 AND parcelas.excluido_em IS NULL AND (composicao.credito<>0 OR composicao.transferido<>0) LIMIT 1`, [input.tenantId, input.id])
    exigirRegra(validarDevolucaoCompra({ temCreditosOuRenegociacoes: adjusted.rows.length > 0 }))
    const stockItems = await stockItemsOfPurchase(client, input.tenantId, String(input.id))
    const pedido = new Map<number, number>()
    for (const item of input.itens ?? stockItems.map(item => ({ item_id: item.id, quantidade: item.recebida })))
      if (item.quantidade > 0) pedido.set(Number(item.item_id), Number(((pedido.get(Number(item.item_id)) ?? 0) + item.quantidade).toFixed(4)))
    for (const id of pedido.keys()) if (!stockItems.some(item => item.id === id)) throw new ErpDomainError('VALIDATION_ERROR', 'Um dos itens não pertence a esta compra ou não controla estoque.', 422)
    for (const item of stockItems) exigirRegra(validarQuantidadeDevolucaoCompra({ item: item.descricao, quantidade: pedido.get(item.id) ?? 0, recebida: item.recebida }))
    const tudo = purchase.status === 'recebida' && (!input.itens || (stockItems.length > 0 && stockItems.every(item => (pedido.get(item.id) ?? 0) >= item.quantidade)))
    if (!tudo) {
      if (!pedido.size) throw new ErpDomainError('VALIDATION_ERROR', 'Informe a quantidade a devolver de pelo menos um item.', 422)
      return runErpSystemEffects(client, 'erp.compras.gerenciar', () => returnPartOfPurchase(client, { ...input, motivo }, { stockItems, pedido, n: parciais.length + 1, key, hash }))
    }
    await runWithErpTransactionClient(client, () => reversePurchase(input, true))
    const event = { motivo, chave: key, hash, data: erpToday(), usuario_id: input.actorId, integral: true }
    await client.query("UPDATE erp.compras SET metadata=metadata || jsonb_build_object('devolucao_fornecedor',$3::jsonb),atualizado_por=$4 WHERE empresa_id=$1 AND id=$2", [input.tenantId, input.id, JSON.stringify(event), input.actorId])
    await client.query("INSERT INTO erp.compras_eventos(empresa_id,compra_id,evento,dados,criado_por) VALUES($1,$2,'devolvida_fornecedor',$3::jsonb,$4)", [input.tenantId, input.id, JSON.stringify(event), input.actorId])
    return { id: String(input.id), status: 'devolvida', repetido: false }
  })
}
/** CP-40, devolução de parte: o estoque e a conta a pagar diminuem só pelo que voltou, e o que falta chegar continua pendente. */
async function returnPartOfPurchase(client: SQLClient, input: IdActionInput & { motivo: string }, dados: { stockItems: Array<{ id: number; descricao: string; quantidade: number; recebida: number }>; pedido: Map<number, number>; n: number; key: string; hash: string }) {
  const { stockItems, pedido, n, key, hash } = dados, id = Number(input.id)
  await reverseStockForPurchase(client, { tenantId: input.tenantId, actorId: input.actorId, purchaseId: id, originType: 'devolucao_fornecedor', itens: pedido })
  for (const [item, quantidade] of pedido) await client.query('UPDATE erp.compras_itens SET quantidade_recebida = quantidade_recebida - $3::numeric, atualizado_por = $4 WHERE empresa_id = $1 AND id = $2',
    [input.tenantId, item, quantidade, input.actorId])
  const reducao = await reduzirDocumento(client, { tenantId: input.tenantId, actorId: input.actorId, tipo: 'compra', id,
    quantidades: new Map(stockItems.filter(item => pedido.has(item.id)).map(item => [item.id, Number((item.quantidade - pedido.get(item.id)!).toFixed(4))])) })
  exigirRegra(validarDevolucaoCompra({ semSaldoCentavos: reducao.semSaldoCentavos }))
  const restam = await stockItemsOfPurchase(client, input.tenantId, id)
  const status = !restam.some(item => item.recebida < item.quantidade) ? 'recebida' : restam.some(item => item.recebida > 0) ? 'parcialmente_recebida' : 'confirmada'
  const event = { n, motivo: input.motivo, chave: key, hash, data: erpToday(), usuario_id: input.actorId, valor: Number((reducao.totalAnterior - reducao.total).toFixed(2)),
    itens: [...pedido].map(([compra_item_id, quantidade]) => ({ compra_item_id, quantidade })) }
  await client.query(`UPDATE erp.compras SET status = $3, versao = versao + 1, atualizado_por = $4,
    metadata = jsonb_set(metadata, '{devolucoes_parciais}', coalesce(metadata->'devolucoes_parciais', '[]'::jsonb) || $5::jsonb) WHERE empresa_id = $1 AND id = $2`,
    [input.tenantId, id, status, input.actorId, JSON.stringify([event])])
  await client.query("INSERT INTO erp.compras_eventos(empresa_id,compra_id,evento,dados,criado_por) VALUES($1,$2,'devolvida_fornecedor_parcial',$3::jsonb,$4)",
    [input.tenantId, id, JSON.stringify({ ...event, reducao }), input.actorId])
  return { id: String(id), status: 'devolvida_em_parte', parcial: n, repetido: false }
}
async function reversePurchase(input: IdActionInput, supplierReturn = false) {
  return withTransaction(async (client) => {
    const purchaseResult = await client.query(
      `SELECT id, empresa_id, status
       FROM erp.compras
       WHERE empresa_id = $1
         AND id = $2
         AND excluido_em IS NULL
       FOR UPDATE`,
      [input.tenantId, input.id],
    )
    const purchase = purchaseResult.rows[0] as { id: string | number; status: string } | undefined
    if (!purchase) throw new ErpDomainError('VALIDATION_ERROR', 'Compra não encontrada.')
    if (purchase.status === 'cancelada') return { id: String(purchase.id), status: 'cancelada' }
    await runErpSystemEffects(client, 'erp.compras.gerenciar', () => travarTituloDoDocumento(client, { tenantId: input.tenantId, tipo: 'compra', id: Number(purchase.id) }))
    return runErpSystemEffects(client, 'erp.compras.gerenciar', () => reverseLockedPurchase(client, input, purchase, supplierReturn))
  })
}
/** Travas e efeitos do cancelamento (ou da devolução) sobre a compra já carregada e travada. */
async function reverseLockedPurchase(client: SQLClient, input: IdActionInput, purchase: { id: string | number; status: string }, supplierReturn: boolean) {

  // CP-31: compra com mercadoria recebida se devolve ao fornecedor (CP-40); a devolução usa este mesmo caminho.
  if (!supplierReturn) {
    const receipts = await client.query(
      // Líquido: o que já voltou ao fornecedor não impede cancelar o resto.
      "SELECT 1 FROM erp.movimentacoes_estoque WHERE empresa_id=$1 AND origem_tipo IN ('compra','devolucao_fornecedor') AND origem_id=$2 GROUP BY produto_id HAVING sum(quantidade)>0 LIMIT 1",
      [input.tenantId, purchase.id])
    exigirRegra(validarCancelamentoCompra({ temRecebimento: receipts.rows.length > 0 }))
  }

  const invoiceResult = await client.query(
    `SELECT id
     FROM erp.notas_fiscais
     WHERE empresa_id = $1
       AND compra_id = $2
       AND excluido_em IS NULL
       AND status NOT IN ('cancelada', 'falha')
       AND NOT EXISTS (SELECT 1 FROM erp.compras c WHERE c.empresa_id = $1 AND c.id = $2 AND c.metadata ? 'devolucoes_parciais')
     LIMIT 1`,
    [input.tenantId, purchase.id],
  )
  exigirRegra(validarCancelamentoCompra({ temNotaAtiva: Boolean(invoiceResult.rows[0]) && !supplierReturn }))

  const paymentResult = await client.query(
    `SELECT pagamentos.id
     FROM erp.pagamentos AS pagamentos
     JOIN erp.contas_pagar_parcelas AS parcelas
       ON parcelas.empresa_id = pagamentos.empresa_id
      AND parcelas.id = pagamentos.conta_pagar_parcela_id
     JOIN erp.contas_pagar AS contas
       ON contas.empresa_id = parcelas.empresa_id
      AND contas.id = parcelas.conta_pagar_id
     WHERE pagamentos.empresa_id = $1
       AND contas.compra_id = $2
       AND pagamentos.excluido_em IS NULL
       AND pagamentos.estornado_em IS NULL
       AND pagamentos.estorno_de_pagamento_id IS NULL
     LIMIT 1`,
    [input.tenantId, purchase.id],
  )
  exigirRegra(validarCancelamentoCompra({ temPagamento: Boolean(paymentResult.rows[0]) }))

  await reverseStockForPurchase(client, {
    tenantId: input.tenantId,
    actorId: input.actorId,
    purchaseId: Number(purchase.id),
    originType: supplierReturn ? 'devolucao_fornecedor' : undefined,
  })

  await client.query(
    `UPDATE erp.contas_pagar_parcelas AS parcelas
     SET status = 'cancelado', atualizado_por = $3
     FROM erp.contas_pagar AS contas
     WHERE parcelas.empresa_id = contas.empresa_id
       AND parcelas.conta_pagar_id = contas.id
       AND contas.empresa_id = $1
       AND contas.compra_id = $2
       AND parcelas.excluido_em IS NULL`,
    [input.tenantId, purchase.id, input.actorId],
  )
  await client.query(
    `UPDATE erp.contas_pagar
     SET status = 'cancelado', cancelado_em = COALESCE(cancelado_em, now()), atualizado_por = $3
     WHERE empresa_id = $1
       AND compra_id = $2
       AND excluido_em IS NULL`,
    [input.tenantId, purchase.id, input.actorId],
  )
  const updated = await client.query(
    `UPDATE erp.compras
     SET status = 'cancelada', tipo_movimento = 'cancelada', cancelada_em = COALESCE(cancelada_em, now()), versao = versao + 1, atualizado_por = $3
     WHERE empresa_id = $1
       AND id = $2
     RETURNING id::text, status`,
    [input.tenantId, purchase.id, input.actorId],
  )
  await client.query(
    `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
     VALUES ($1, $2, 'cancelada', '{}'::jsonb, $3)`,
    [input.tenantId, purchase.id, input.actorId],
  )
  return updated.rows[0]
}
export async function createPurchaseRecord(client: SQLClient, input: CreateInput) {
  const idempotencyKey = normalizedIdempotencyKey(input.idempotencyKey || input.values.chave_idempotencia)
  const requestHash = idempotencyKey ? await commercialRequest(client, input.tenantId, 'compra', idempotencyKey, input.values) : null
  if (idempotencyKey) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`erp:compra:${input.tenantId}:${idempotencyKey}`])
    const existing = await client.query(
      `SELECT id, metadata->>'requisicao_hash' AS hash FROM erp.compras
       WHERE empresa_id = $1 AND chave_idempotencia = $2 AND excluido_em IS NULL LIMIT 1`,
      [input.tenantId, idempotencyKey],
    )
    if (existing.rows[0]) {
      // GE-31: a mesma identificação com outro conteúdo é outra operação. Compras antigas não guardam o conteúdo.
      if (existing.rows[0].hash && requestHash) assertOperationReplay(existing.rows[0].hash, requestHash)
      return { id: String(existing.rows[0].id) }
    }
  }
  const supplierId = numericId(input.values.fornecedor_id, 'Fornecedor')
  const items: Array<PurchaseItemInput & { metadata?: Record<string, unknown> }> = normalizePurchaseItems(input.values)
  for (const item of items) {
    if (!item.produtoId || !item.unidade) continue
    const line = await toStockUnit(client, input.tenantId, { produtoId: item.produtoId, unidade: item.unidade, quantidade: item.quantidade, valorUnitario: item.valorUnitario, bruto: item.valorBruto, total: item.valorLiquido }) // CP-54
    if (line.fator === 1) continue
    Object.assign(item, { metadata: conversionNote(item.unidade, item.quantidade, line), unidade: line.unidade, quantidade: line.quantidade, valorUnitario: line.valorUnitario,
      percentualDesconto: null, valorDesconto: line.valorDesconto, valorBruto: line.valorBruto })
  }
  const subtotal = Number(items.reduce((sum, item) => sum + item.valorLiquido, 0).toFixed(2))
  const discountType = optionalText(input.values.tipo_desconto)
  const discount = money(input.values.desconto)
  // CP-03: em percentual, o desconto sai do subtotal, na mesma conta do banco.
  const discountValue = discountType === 'percentual' ? discountAmount(subtotal, discount, 'percentual') : discount
  const freight = money(input.values.frete)
  const insurance = money(input.values.seguro)
  const otherExpenses = money(input.values.outras_despesas)
  const retainedTaxes = money(input.values.impostos_retidos)
  const total = Number((subtotal - discountValue + freight + insurance + otherExpenses - retainedTaxes).toFixed(2))
  if (total < 0) throw new ErpDomainError('VALIDATION_ERROR', 'Descontos e retencoes não podem superar o valor da compra.')
  const purchaseDate = dateText(input.values.data_compra) || erpToday()
  const dueDate = dateText(input.values.data_vencimento) || purchaseDate
  const number = optionalText(input.values.numero) || await nextDocumentNumber(client, input.tenantId, 'compra', purchaseDate)
  const generateFinancial = booleanValue(input.values.gera_financeiro ?? true)
  const movement = purchaseMovement(input.values.tipo_movimento)
  // Sem tipo informado (ex.: chat), compra só de serviços é de serviço; antes virava "produto" e liberava a devolução ao fornecedor (CP-40).
  const type = input.values.tipo_compra == null || input.values.tipo_compra === ''
    ? (items.length > 0 && items.every(item => !item.produtoId) ? 'servico' : 'produto')
    : purchaseType(input.values.tipo_compra)
  // Stock receipts are explicit: an effective purchase must remain pending until its items enter stock.
  const stockProducts = items.filter(item => item.produtoId).map(item => item.produtoId)
  const stockCheck = movement === 'compra' && stockProducts.length
    ? await client.query('SELECT EXISTS(SELECT 1 FROM erp.produtos WHERE empresa_id=$1 AND id=ANY($2::bigint[]) AND controla_estoque) AS requires_receipt', [input.tenantId, stockProducts])
    : null
  const status = stockCheck?.rows[0]?.requires_receipt ? 'confirmada' : purchaseStatusForMovement(movement)

  const supplierResult = await client.query(
    `SELECT id, nome, documento, ativo
     FROM erp.entidades
     WHERE empresa_id = $1
       AND id = $2
       AND eh_fornecedor = true
       AND excluido_em IS NULL
     LIMIT 1`,
    [input.tenantId, supplierId],
  )
  if (!supplierResult.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Fornecedor não encontrado.')
  const supplier = supplierResult.rows[0]
  if (!input.aceitaInativos) { // CP-15
    exigirRegra(validarCadastroAtivo({ tipo: 'fornecedor', nome: String(supplier.nome), ativo: supplier.ativo === true }))
    for (const [tipo, tabela, ids] of [['produto', 'produtos', items.map(item => item.produtoId)], ['serviço', 'servicos', items.map(item => item.servicoId)]] as const) {
      const wanted = ids.filter(Boolean)
      const inactive = wanted.length ? (await client.query(`SELECT nome FROM erp.${tabela} WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND NOT ativo ORDER BY id LIMIT 1`, [input.tenantId, wanted])).rows[0] : null
      if (inactive) exigirRegra(validarCadastroAtivo({ tipo, nome: String(inactive.nome), ativo: false }))
    }
  }

  const rawInstallments = Array.isArray(input.values.parcelas)
    ? input.values.parcelas
    : [{ numero_parcela: 1, descricao: 'Parcela 1', data_vencimento: dueDate, valor: total }]
  const condition = { parcelas: rawInstallments }

  const purchaseResult = await client.query(
    `INSERT INTO erp.compras (
       empresa_id,
       fornecedor_id,
       numero,
       data_compra,
       data_competencia,
       data_prevista_entrega,
       status,
       tipo_compra,
       tipo_movimento,
       natureza_operacao_id,
       atualiza_estoque,
       origem,
       fornecedor_nome_snapshot,
       fornecedor_documento_snapshot,
       categoria_id,
       centro_custo_id,
       conta_financeira_id,
       metodo_pagamento_id,
       subtotal,
       tipo_desconto,
       desconto,
       frete,
       seguro,
       outras_despesas,
       impostos_retidos,
       total,
       condicao_pagamento,
       gera_financeiro,
       observacoes,
       chave_idempotencia,
       confirmada_em,
       recebida_em,
       criado_por,
       atualizado_por
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
       COALESCE((SELECT atualiza_estoque FROM erp.naturezas_operacao_compra WHERE empresa_id = $1 AND id = $10), false),
       'manual', $11, $12,
       $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24,
       $25::jsonb, $26, $27, $28,
       CASE WHEN $9 = 'compra' THEN now() ELSE NULL END,
       CASE WHEN $7 = 'recebida' THEN now() ELSE NULL END, $29, $29
     )
     RETURNING id, empresa_id, fornecedor_id, numero, data_compra, data_competencia,
       status, tipo_compra, tipo_movimento, origem, categoria_id, centro_custo_id,
       conta_financeira_id, metodo_pagamento_id, total, condicao_pagamento,
       gera_financeiro, fornecedor_nome_snapshot, fornecedor_documento_snapshot`,
    [
      input.tenantId,
      supplierId,
      number,
      purchaseDate,
      dateText(input.values.data_competencia) || purchaseDate,
      dateText(input.values.data_prevista_entrega),
      status,
      type,
      movement,
      optionalNumericId(input.values.natureza_operacao_id),
      supplier.nome,
      supplier.documento,
      optionalNumericId(input.values.categoria_id),
      optionalNumericId(input.values.centro_custo_id),
      optionalNumericId(input.values.conta_financeira_id),
      optionalNumericId(input.values.metodo_pagamento_id),
      subtotal,
      discountType,
      discount,
      freight,
      insurance,
      otherExpenses,
      retainedTaxes,
      total,
      JSON.stringify(condition),
      generateFinancial,
      optionalText(input.values.observacoes),
      idempotencyKey,
      input.actorId,
    ],
  )
  const purchaseId = Number(purchaseResult.rows[0]?.id)
  if (requestHash) await client.query(`UPDATE erp.compras SET metadata = metadata || jsonb_build_object('requisicao_hash', $3::text) WHERE empresa_id = $1 AND id = $2`, [input.tenantId, purchaseId, requestHash])
  // The chosen stock location is where the goods arrive on receipt.
  const purchaseLocation = optionalNumericId(input.values.local_estoque_id)
  if (purchaseLocation) await client.query('UPDATE erp.compras SET local_estoque_id = $3 WHERE empresa_id = $1 AND id = $2', [input.tenantId, purchaseId, purchaseLocation])
  // Número da nota ou documento do fornecedor.
  const reference = optionalText(input.values.codigo_referencia)
  if (reference && reference.length > 60) throw new ErpDomainError('VALIDATION_ERROR', 'Código de referência: até 60 caracteres.')
  if (reference) await client.query('UPDATE erp.compras SET codigo_referencia = $3 WHERE empresa_id = $1 AND id = $2', [input.tenantId, purchaseId, reference])

  for (const item of items) {
    await client.query(
      `INSERT INTO erp.compras_itens (
         empresa_id, compra_id, produto_id, servico_id, descricao, detalhes, unidade,
         quantidade, valor_unitario, percentual_desconto, valor_desconto, valor_bruto,
         valor_liquido, total, item_descricao_snapshot, item_unidade_snapshot,
         criado_por, atualizado_por, metadata
       )
       SELECT $1, $2, $3, $4, d.descricao, $6, $7, $8, $9, $10, $11, $12, $13, $13, d.descricao, $7, $14, $14, $15::jsonb
       FROM (SELECT coalesce(nullif($5::text, ''),
         (SELECT nome FROM erp.produtos WHERE empresa_id = $1 AND id = $3),
         (SELECT nome FROM erp.servicos WHERE empresa_id = $1 AND id = $4),
         CASE WHEN $3::bigint IS NOT NULL THEN 'Produto ' || $3::text ELSE 'Serviço ' || $4::text END) AS descricao) d`,
      [
        input.tenantId,
        purchaseId,
        item.produtoId,
        item.servicoId,
        item.descricao,
        item.detalhes,
        item.unidade,
        item.quantidade,
        item.valorUnitario,
        item.percentualDesconto,
        item.valorDesconto,
        item.valorBruto,
        item.valorLiquido,
        input.actorId,
        JSON.stringify(item.metadata || {}),
      ],
    )
  }

  const purchase = purchaseResult.rows[0] as PurchaseRow
  const normalizedInstallments = total > 0 ? normalizePurchaseInstallments(purchase) : []
  for (const installment of normalizedInstallments) {
    await client.query(
      `INSERT INTO erp.compras_parcelas_previstas (
         empresa_id, compra_id, numero_parcela, descricao, data_vencimento, valor,
         percentual, conta_financeira_id, metodo_pagamento_id, observacoes,
         criado_por, atualizado_por
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [
        input.tenantId,
        purchaseId,
        installment.numeroParcela,
        installment.descricao,
        installment.dataVencimento,
        installment.valor,
        installment.percentual,
        installment.contaFinanceiraId || optionalNumericId(input.values.conta_financeira_id),
        installment.metodoPagamentoId || optionalNumericId(input.values.metodo_pagamento_id),
        installment.observacoes,
        input.actorId,
      ],
    )
  }

  if (!input.temporary) {
    await client.query(
      `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
       VALUES ($1, $2, 'criada', $3::jsonb, $4)`,
      [input.tenantId, purchaseId, JSON.stringify({ tipo_movimento: movement }), input.actorId],
    )
  }

  // CP-13, CP-14: a compra gera a conta a pagar; o pedido, a previsão. A cópia temporária da edição não gera nada.
  if (generateFinancial && total > 0 && !input.temporary && (movement === 'compra' || ehPedidoDeCompra(movement))) {
    await runErpSystemEffects(client, 'erp.compras.gerenciar', () => createOrUpdatePurchasePayable(client, purchase, input.actorId, movement === 'compra' ? 'efetivo' : 'previsao'))
  }

  return { id: String(purchaseId) }
}
export async function updateErpPurchaseDraft(input: {
  tenantId: number
  actorId: number
  id: string | number
  expectedVersion: number
  values: Record<string, unknown>
}) {
  const id = numericId(input.id, 'Compra')
  await withTransaction(async (client) => {
    const currentResult = await client.query(
      `SELECT id, numero, status, tipo_movimento, fornecedor_id, versao,
         EXISTS (SELECT 1 FROM erp.compras_itens i WHERE i.empresa_id = compras.empresa_id AND i.compra_id = compras.id AND i.excluido_em IS NULL AND i.quantidade_recebida > 0) AS recebida_em_parte
       FROM erp.compras
       WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL FOR UPDATE`, [input.tenantId, id],
    )
    const current = currentResult.rows[0]
    if (!current) throw new ErpDomainError('VALIDATION_ERROR', 'Compra não encontrada.')
    exigirRegra(validarEdicaoCompra({ situacao: String(current.status), tipoMovimento: String(current.tipo_movimento), temRecebimento: Boolean(current.recebida_em_parte) })) // CP-07
    const order = ehPedidoDeCompra(current.tipo_movimento)
    if (order && numericId(input.values.fornecedor_id, 'Fornecedor') !== Number(current.fornecedor_id))
      throw new ErpDomainError('VALIDATION_ERROR', 'O fornecedor de um pedido de compra não muda. Cancele este pedido e faça outro.')
    exigirRegra(conferirVersao({ atual: Number(current.versao), esperada: input.expectedVersion, documento: 'Esta compra' }))

    const staged = await createPurchaseRecord(client, {
      tenantId: input.tenantId, actorId: input.actorId, entityId: 'pedidos-compra', temporary: true,
      values: { ...input.values, numero: `TMP-COM-${id}-${Date.now()}`, tipo_movimento: current.tipo_movimento },
    })
    const stagedId = numericId(staged.id, 'Compra temporaria')
    await client.query(`DELETE FROM erp.compras_itens WHERE empresa_id = $1 AND compra_id = $2`, [input.tenantId, id])
    await client.query(`DELETE FROM erp.compras_parcelas_previstas WHERE empresa_id = $1 AND compra_id = $2`, [input.tenantId, id])
    await client.query(`UPDATE erp.compras_itens SET compra_id = $3 WHERE empresa_id = $1 AND compra_id = $2`, [input.tenantId, stagedId, id])
    await client.query(`UPDATE erp.compras_parcelas_previstas SET compra_id = $3 WHERE empresa_id = $1 AND compra_id = $2`, [input.tenantId, stagedId, id])
    const updated = await client.query(
      `UPDATE erp.compras AS target SET
         fornecedor_id = source.fornecedor_id, numero = $4, data_compra = source.data_compra, codigo_referencia = source.codigo_referencia,
         data_competencia = source.data_competencia, data_prevista_entrega = source.data_prevista_entrega,
         tipo_compra = source.tipo_compra, natureza_operacao_id = source.natureza_operacao_id,
         atualiza_estoque = source.atualiza_estoque,
         fornecedor_nome_snapshot = source.fornecedor_nome_snapshot,
         fornecedor_documento_snapshot = source.fornecedor_documento_snapshot,
         categoria_id = source.categoria_id, centro_custo_id = source.centro_custo_id,
         conta_financeira_id = source.conta_financeira_id, metodo_pagamento_id = source.metodo_pagamento_id,
         subtotal = source.subtotal, tipo_desconto = source.tipo_desconto, desconto = source.desconto,
         frete = source.frete, seguro = source.seguro, outras_despesas = source.outras_despesas,
         impostos_retidos = source.impostos_retidos, total = source.total,
         condicao_pagamento = source.condicao_pagamento, gera_financeiro = source.gera_financeiro,
         observacoes = source.observacoes, local_estoque_id = COALESCE(source.local_estoque_id, target.local_estoque_id),
         versao = target.versao + 1, atualizado_por = $5
       FROM erp.compras AS source
       WHERE target.empresa_id = $1 AND target.id = $2 AND source.empresa_id = target.empresa_id
         AND source.id = $3 AND target.versao = $6
       RETURNING target.*`,
      [input.tenantId, id, stagedId, optionalText(input.values.numero) || current.numero, input.actorId, input.expectedVersion],
    )
    if (!updated.rows[0]) exigirRegra(versaoMudou('Esta compra'))
    await client.query(`DELETE FROM erp.compras WHERE empresa_id = $1 AND id = $2`, [input.tenantId, stagedId])
    if (order) await runErpSystemEffects(client, 'erp.compras.gerenciar', async () => { // CP-14: a previsão acompanha o pedido
      const purchase = updated.rows[0] as PurchaseRow
      if (purchase.gera_financeiro && money(purchase.total) > 0) await createOrUpdatePurchasePayable(client, purchase, input.actorId, 'previsao')
      else await dropPurchaseForecast(client, input.tenantId, id, input.actorId)
    })
    await client.query(
      `INSERT INTO erp.compras_eventos (empresa_id, compra_id, evento, dados, criado_por)
       VALUES ($1, $2, 'atualizada', $3::jsonb, $4)`,
      [input.tenantId, id, JSON.stringify({ versao: updated.rows[0].versao, numero: updated.rows[0].numero, total: updated.rows[0].total }), input.actorId],
    )
  })
  return getErpPurchaseDetails(input.tenantId, id)
}
