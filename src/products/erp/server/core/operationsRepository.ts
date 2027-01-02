import { situacaoDoContratoSql } from '../vendas/situacaoDoContrato'
import type { OperationKpiOptions } from './operationPagination'
import { commercialRequest, assertCommercialReplay } from '../vendas/commercialIdempotency'
import { isRetiredErpOperationReport } from '@/products/erp/shared/reportCatalog'
import { createSalesContract, generateContractSales } from '../vendas/salesContracts'
import { runQuery, withTransaction } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { assertErpPeriodOpen } from '@/products/erp/server/contabilidade/periodRepository'
import { readOperationPage } from './operationPagination'
import { erpToday } from '@/products/erp/server/core/businessDate'
import { exigirRegra } from '@/products/erp/server/core/exigirRegra'
import { validarDataExtrato, validarRepasse, validarTransferencia } from '@/products/erp/regras/contas-bancarias'
import { requireCents } from '@/products/erp/shared/erpMoney'
import { settleDifference } from '@/products/erp/server/financeiro/settlementDifference'
import { CARD_TRANSFER_TOLERANCE, concludeCardTransfer, createLinks, distantDateWarning, loadBankMovement, movementReference, undoLinks } from '@/products/erp/server/financeiro/reconciliationLinks'
import { movementReferences, reconcileGroup } from '@/products/erp/server/financeiro/groupReconciliation'

type ActorInput = { tenantId: number; actorId: number }

export type ErpOperationListInput = {
  page?: number
  pageSize?: number
  query?: string
  exportLimit?: number
  /** Filtros da lista (`filter.<nome>` na URL), inclusive o cartão escolhido (`kpi`). */
  filters?: Record<string, string>
}

export type ErpOperationPage = {
  records: Record<string, unknown>[]
  total: number
  page: number
  pageSize: number
  /** Cartões da lista: valor e quantidade de cada um, sem o filtro do cartão escolhido. */
  kpis?: Record<string, { valor: number; quantidade: number }>
}

export type ErpOperationCatalogSource = 'products' | 'services' | 'customers' | 'accounts' | 'locations' | 'origin-locations' | 'payments'

function requiredId(value: unknown, label: string) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new ErpDomainError('VALIDATION_ERROR', `${label}: valor inválido.`)
  return parsed
}

function amount(value: unknown, label: string, allowZero = false) {
  const parsed = Number(String(value ?? '').replace(',', '.'))
  if (!Number.isFinite(parsed) || (allowZero ? parsed < 0 : parsed <= 0)) throw new ErpDomainError('VALIDATION_ERROR', `${label}: valor inválido.`)
  return Number(parsed.toFixed(4))
}

function optionalText(value: unknown) {
  const normalized = String(value ?? '').trim()
  return normalized || null
}

function requiredText(value: unknown, label: string) {
  const normalized = optionalText(value)
  if (!normalized) throw new ErpDomainError('VALIDATION_ERROR', `${label} é obrigatório.`)
  return normalized
}

function dateText(value: unknown, fallback = true) {
  const normalized = optionalText(value)
  if (!normalized && fallback) return erpToday()
  if (!normalized || !/^\d{4}-\d{2}-\d{2}$/.test(normalized)) throw new ErpDomainError('VALIDATION_ERROR', 'Data inválida.')
  return normalized
}

function databaseDateText(value: unknown) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : dateText(value)
}

export async function searchErpOperationsCatalog(input: {
  tenantId: number
  source: ErpOperationCatalogSource
  query?: string
  limit?: number
  transactionId?: number
  /** Inclui os repasses previstos do cartão (para juntar vários numa linha do extrato). */
  repasses?: boolean
}) {
  const limit = Math.min(50, Math.max(10, Math.floor(Number(input.limit) || 20)))
  const params: unknown[] = [input.tenantId, input.query?.trim() || '', limit]
  const commonSearch = `($2 = '' OR concat_ws(' ', nome, codigo) ILIKE '%' || $2 || '%')`
  if (input.source === 'products') {
    return runQuery(`SELECT id::text AS value, concat_ws(' - ', nome, NULLIF(sku, '')) AS label FROM erp.produtos WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND ${commonSearch} ORDER BY nome LIMIT $3`, params)
  }
  if (input.source === 'services') {
    return runQuery(`SELECT id::text AS value, concat_ws(' - ', nome, NULLIF(codigo, '')) AS label FROM erp.servicos WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND ${commonSearch} ORDER BY nome LIMIT $3`, params)
  }
  if (input.source === 'customers') {
    return runQuery(`SELECT id::text AS value, concat_ws(' - ', nome, NULLIF(documento, '')) AS label FROM erp.entidades WHERE empresa_id = $1 AND eh_cliente AND ativo AND excluido_em IS NULL AND ($2 = '' OR concat_ws(' ', nome, documento, email) ILIKE '%' || $2 || '%') ORDER BY nome LIMIT $3`, params)
  }
  if (input.source === 'accounts') {
    return runQuery(`SELECT id::text AS value, nome AS label FROM erp.contas_financeiras WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND ($2 = '' OR concat_ws(' ', nome, banco, conta) ILIKE '%' || $2 || '%') ORDER BY padrao DESC, nome LIMIT $3`, params)
  }
  if (input.source === 'locations') {
    return runQuery(`SELECT id::text AS value, concat_ws(' - ', nome, NULLIF(codigo, '')) AS label FROM erp.locais_estoque WHERE empresa_id = $1 AND ativo AND excluido_em IS NULL AND ${commonSearch} ORDER BY padrao DESC, nome LIMIT $3`, params)
  }
  // ES-22: a origem de uma transferência também pode ser um local desativado que ainda tem saldo.
  if (input.source === 'origin-locations') {
    return runQuery(`SELECT id::text AS value, concat_ws(' - ', nome, NULLIF(codigo, '')) || CASE WHEN ativo THEN '' ELSE ' (desativado)' END AS label FROM erp.locais_estoque l WHERE empresa_id = $1 AND excluido_em IS NULL
      AND (ativo OR EXISTS (SELECT 1 FROM erp.saldos_estoque s WHERE s.empresa_id = l.empresa_id AND s.local_estoque_id = l.id AND s.quantidade_fisica > 0)) AND ${commonSearch} ORDER BY ativo DESC, padrao DESC, nome LIMIT $3`, params)
  }
  if (input.transactionId !== undefined && (!Number.isSafeInteger(input.transactionId) || input.transactionId <= 0))
    throw new ErpDomainError('VALIDATION_ERROR', 'Transação inválida.', 422)
  const payments = await runQuery<{
    value: string; tipo: string; data: string; valor: string; falta: string; documento: string; entidade: string; conta: string
  }>(
    `SELECT pagamentos.id::text AS value,
       pagamentos.tipo, to_char(pagamentos.data_pagamento,'DD/MM/YYYY') AS data,
       pagamentos.valor_liquido::text AS valor, contas.nome AS conta,
       (pagamentos.valor_liquido-coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id=pagamentos.empresa_id AND i.pagamento_id=pagamentos.id AND i.desfeito_em IS NULL),0))::text AS falta,
       coalesce(receber.descricao,pagar.descricao,'') AS documento,
       coalesce(cliente.nome,fornecedor.nome,'') AS entidade
     FROM erp.pagamentos
     JOIN erp.contas_financeiras contas ON contas.empresa_id=pagamentos.empresa_id AND contas.id=pagamentos.conta_financeira_id
     LEFT JOIN erp.contas_receber_parcelas rp ON rp.empresa_id=pagamentos.empresa_id AND rp.id=pagamentos.conta_receber_parcela_id
     LEFT JOIN erp.contas_receber receber ON receber.empresa_id=rp.empresa_id AND receber.id=rp.conta_receber_id
     LEFT JOIN erp.entidades cliente ON cliente.empresa_id=receber.empresa_id AND cliente.id=receber.cliente_id
     LEFT JOIN erp.contas_pagar_parcelas pp ON pp.empresa_id=pagamentos.empresa_id AND pp.id=pagamentos.conta_pagar_parcela_id
     LEFT JOIN erp.contas_pagar pagar ON pagar.empresa_id=pp.empresa_id AND pagar.id=pp.conta_pagar_id
     LEFT JOIN erp.entidades fornecedor ON fornecedor.empresa_id=pagar.empresa_id AND fornecedor.id=pagar.fornecedor_id
     WHERE pagamentos.empresa_id = $1 AND pagamentos.excluido_em IS NULL
       AND pagamentos.estornado_em IS NULL AND pagamentos.estorno_de_pagamento_id IS NULL
       AND NOT pagamentos.conciliado AND pagamentos.valor_liquido > 0
       AND coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id=pagamentos.empresa_id AND i.pagamento_id=pagamentos.id AND i.desfeito_em IS NULL),0) < pagamentos.valor_liquido
       AND ($4::bigint IS NULL OR EXISTS (SELECT 1 FROM erp.transacoes_bancarias t
         WHERE t.empresa_id=pagamentos.empresa_id AND t.id=$4 AND t.status='pendente' AND t.excluido_em IS NULL
         AND t.conta_financeira_id=pagamentos.conta_financeira_id
         AND (t.tipo='credito')=(pagamentos.tipo='receber')))
       AND ($2 = '' OR concat_ws(' ', pagamentos.id::text,pagamentos.tipo, pagamentos.origem, pagamentos.valor_liquido::text,receber.descricao,pagar.descricao,cliente.nome,fornecedor.nome,contas.nome) ILIKE '%' || $2 || '%')
     -- Numa linha do extrato, primeiro os de mesmo valor e os de data mais próxima.
     ORDER BY (SELECT abs(t.valor-pagamentos.valor_liquido)>0.005 FROM erp.transacoes_bancarias t WHERE t.empresa_id=pagamentos.empresa_id AND t.id=$4),
       (SELECT abs(t.data_transacao-pagamentos.data_pagamento) FROM erp.transacoes_bancarias t WHERE t.empresa_id=pagamentos.empresa_id AND t.id=$4),
       pagamentos.data_pagamento DESC,pagamentos.id DESC LIMIT $3`,
    [...params,input.transactionId ?? null],
  )
  // Adiantamentos e transferências também aparecem no extrato. O valor leva o tipo na frente (reconciliationLinks.ts).
  const others = input.transactionId === undefined ? [] : await runQuery<{ value: string; titulo: string; data: string; valor: string; falta: string; entidade: string; conta: string }>(
    `WITH t AS (SELECT * FROM erp.transacoes_bancarias WHERE empresa_id = $1 AND id = $4 AND status = 'pendente' AND excluido_em IS NULL),
     movimentos AS (
       SELECT 'adiantamento:' || a.id AS value, a.id, CASE WHEN a.tipo = 'devolucao' THEN 'Devolução de adiantamento' ELSE 'Adiantamento' END AS titulo,
         a.data_movimento AS dia, a.valor, a.valor - coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = a.empresa_id AND i.adiantamento_id = a.id AND i.desfeito_em IS NULL), 0) AS falta, e.nome AS entidade
       FROM erp.adiantamentos a JOIN t ON t.conta_financeira_id = a.conta_financeira_id JOIN erp.entidades e ON e.empresa_id = a.empresa_id AND e.id = a.entidade_id
       WHERE a.empresa_id = $1 AND a.tipo <> 'reversao' AND (t.tipo = 'credito') = ((a.lado = 'receber') = (a.tipo = 'constituicao'))
         AND NOT EXISTS (SELECT 1 FROM erp.adiantamentos r WHERE r.empresa_id = a.empresa_id AND r.reversao_de_id = a.id)
         AND coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i WHERE i.empresa_id = a.empresa_id AND i.adiantamento_id = a.id AND i.desfeito_em IS NULL), 0) < a.valor
       UNION ALL
       SELECT 'transferencia:' || f.id, f.id, 'Transferência', f.data_transferencia, f.valor,
         f.valor - coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i JOIN erp.transacoes_bancarias o ON o.empresa_id = i.empresa_id AND o.id = i.transacao_bancaria_id
           WHERE i.empresa_id = f.empresa_id AND i.transferencia_financeira_id = f.id AND i.desfeito_em IS NULL AND o.conta_financeira_id = t.conta_financeira_id), 0), concat_ws(' para ', origem.nome, destino.nome)
       FROM erp.transferencias_financeiras f JOIN t ON t.conta_financeira_id = CASE WHEN t.tipo = 'debito' THEN f.conta_origem_id ELSE f.conta_destino_id END
       JOIN erp.contas_financeiras origem ON origem.empresa_id = f.empresa_id AND origem.id = f.conta_origem_id
       JOIN erp.contas_financeiras destino ON destino.empresa_id = f.empresa_id AND destino.id = f.conta_destino_id
       WHERE f.empresa_id = $1 AND f.status = 'concluida' AND f.pagamento_origem_id IS NULL AND f.excluido_em IS NULL
         AND coalesce((SELECT sum(i.valor_conciliado) FROM erp.conciliacoes_bancarias_itens i JOIN erp.transacoes_bancarias o ON o.empresa_id = i.empresa_id AND o.id = i.transacao_bancaria_id
           WHERE i.empresa_id = f.empresa_id AND i.transferencia_financeira_id = f.id AND i.desfeito_em IS NULL AND o.conta_financeira_id = t.conta_financeira_id), 0) < f.valor
       UNION ALL
       SELECT 'transferencia:' || f.id, f.id, 'Repasse do cartão', f.data_transferencia, f.valor, f.valor, coalesce(f.descricao, '')
       FROM erp.transferencias_financeiras f JOIN t ON t.conta_financeira_id = f.conta_destino_id AND t.tipo = 'credito'
       WHERE $5::boolean AND f.empresa_id = $1 AND f.status = 'pendente' AND f.pagamento_origem_id IS NOT NULL AND f.excluido_em IS NULL
         AND f.data_transferencia BETWEEN t.data_transacao - 31 AND t.data_transacao + 31)
     SELECT value, titulo, to_char(dia, 'DD/MM/YYYY') AS data, valor::text, falta::text, entidade, '' AS conta FROM movimentos
     WHERE ($2 = '' OR concat_ws(' ', id::text, titulo, valor::text, entidade) ILIKE '%' || $2 || '%') ORDER BY dia DESC, id DESC LIMIT $3`,
    [...params, input.transactionId, Boolean(input.repasses)])
  const money = (value: string) => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value))
  const partly = (row: { valor: string; falta: string }) => Number(row.falta) < Number(row.valor) ? `falta conciliar ${money(row.falta)}` : ''
  return [
    ...payments.map(p => ({ value: p.value, valor: Number(p.falta), label: [
      `#${p.value} ${p.tipo === 'receber' ? 'Recebimento' : 'Pagamento'}`,p.data,money(p.valor),partly(p),p.documento,p.entidade,p.conta,
    ].filter(Boolean).join(' · ') })),
    ...others.map(m => ({ value: m.value, valor: Number(m.falta), label: [`#${m.value.split(':')[1]} ${m.titulo}`, m.data, money(m.valor), partly(m), m.entidade].filter(Boolean).join(' · ') })),
  ]
}

async function listOperationPage(
  tenantId: number,
  selectSql: string,
  orderBy: string,
  input: ErpOperationListInput,
  options?: OperationKpiOptions,
): Promise<ErpOperationPage> {
  return readOperationPage(tenantId, selectSql, orderBy, input, options)
}

export async function listManagementOperation(tenantId: number, resource: string, input: ErpOperationListInput = {}) {
  if (isRetiredErpOperationReport(resource)) {
    throw new ErpDomainError('REPORT_RETIRED', 'Este relatório foi descontinuado.', 410)
  }
  if (resource === 'contratos') {
    return listOperationPage(tenantId,
      `SELECT contratos.id::text, contratos.numero, entidades.nome AS cliente, contratos.descricao,
         contratos.data_inicio, contratos.data_fim, contratos.periodicidade,
         contratos.proxima_geracao_em, ${situacaoDoContratoSql('contratos')} AS status, contratos.tipo_item,
         COALESCE(sum(itens.total), 0) AS valor,
         round(COALESCE(sum(itens.total), 0) / CASE contratos.periodicidade WHEN 'trimestral' THEN 3 WHEN 'semestral' THEN 6 WHEN 'anual' THEN 12 ELSE 1 END, 2) AS valor_mensal
       FROM erp.contratos_vendas AS contratos
       JOIN erp.entidades ON entidades.empresa_id = contratos.empresa_id AND entidades.id = contratos.cliente_id
       LEFT JOIN erp.contratos_vendas_itens AS itens ON itens.empresa_id = contratos.empresa_id AND itens.contrato_id = contratos.id AND itens.contrato_versao_id = (SELECT v.id FROM erp.contratos_vendas_versoes v WHERE v.empresa_id=contratos.empresa_id AND v.contrato_id=contratos.id AND v.status='efetivada' ORDER BY v.numero DESC LIMIT 1)
       WHERE contratos.empresa_id = $1 AND contratos.excluido_em IS NULL
       GROUP BY contratos.id, entidades.nome`,
      'data_inicio DESC, id DESC', input,
      { kind: 'contratos',
        above: (f, push) => (f.periodicidade ? ` AND periodicidade = ${push(f.periodicidade)}` : '')
          + (['produto', 'servico'].includes(f.tipo_item) ? ` AND tipo_item = ${push(f.tipo_item)}` : ''),
        rowFilter: (f, push) => (f.status ? ` AND status = ${push(f.status)}` : '') },
    )
  }
  if (resource === 'conciliacao-bancaria') {
    return listOperationPage(tenantId,
      `SELECT transacoes.id::text, transacoes.data_transacao AS data, contas.nome AS conta,
         transacoes.descricao, transacoes.tipo, transacoes.valor, transacoes.contraparte,
         transacoes.status
       FROM erp.transacoes_bancarias AS transacoes
       JOIN erp.contas_financeiras AS contas ON contas.empresa_id = transacoes.empresa_id AND contas.id = transacoes.conta_financeira_id
       WHERE transacoes.empresa_id = $1 AND transacoes.excluido_em IS NULL`,
      'data DESC, id DESC', input,
      { kind: 'conciliacao',
        above: (f, push) => (['credito', 'debito'].includes(f.tipo) ? ` AND tipo = ${push(f.tipo)}` : '') },
    )
  }
  if (resource === 'transferencias-financeiras') {
    return listOperationPage(tenantId,
      `SELECT transferencias.id::text, transferencias.data_transferencia AS data,
         origem.nome AS origem, destino.nome AS destino, transferencias.valor,
         transferencias.descricao, transferencias.status, transferencias.pagamento_origem_id IS NOT NULL AS repasse_cartao
       FROM erp.transferencias_financeiras AS transferencias
       JOIN erp.contas_financeiras AS origem ON origem.empresa_id = transferencias.empresa_id AND origem.id = transferencias.conta_origem_id
       JOIN erp.contas_financeiras AS destino ON destino.empresa_id = transferencias.empresa_id AND destino.id = transferencias.conta_destino_id
       WHERE transferencias.empresa_id = $1 AND transferencias.excluido_em IS NULL`,
      'data DESC, id DESC', input,
    )
  }
  if (resource === 'importacoes') {
    return listOperationPage(tenantId,
      `SELECT id::text, nome_arquivo AS arquivo, tipo, criado_em AS data, total_linhas,
         total_importadas AS importadas, total_erros AS erros, status
       FROM erp.importacoes_dados WHERE empresa_id = $1`,
      'data DESC, id DESC', input,
    )
  }
  if (resource === 'giro-estoque') {
    return listOperationPage(tenantId,
      `SELECT concat(p.produto_id::text, '-', p.local_estoque_id::text) AS id, p.produto,
         p.local_estoque AS local, p.quantidade_fisica, m.saidas AS saidas_90_dias,
         CASE WHEN p.quantidade_fisica>0 THEN m.saidas/p.quantidade_fisica ELSE NULL END AS giro_90_dias,
         CASE WHEN p.quantidade_fisica>0 THEN 'Saldo atual' ELSE 'Sem saldo para calcular' END AS referencia
       FROM erp.vw_posicao_estoque p
       CROSS JOIN LATERAL (SELECT COALESCE(sum(-quantidade),0) AS saidas FROM erp.movimentacoes_estoque
         WHERE empresa_id=p.empresa_id AND produto_id=p.produto_id AND local_estoque_id=p.local_estoque_id
           AND quantidade<0 AND ocorrido_em BETWEEN now()-interval '90 days' AND now()) m
       WHERE p.empresa_id = $1`,
      'giro_90_dias DESC, produto', input,
    )
  }
  throw new ErpDomainError('NOT_FOUND', 'Módulo gerencial desconhecido.', 404)
}

/** CB-04: dinheiro só se move em conta ativa. A trava impede que a conta seja desativada no meio da operação. */
async function requireActiveAccounts(client: Parameters<typeof assertErpPeriodOpen>[0], tenantId: number, ids: number[]) {
  const { rows } = await client.query(
    `SELECT id FROM erp.contas_financeiras WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND ativo AND excluido_em IS NULL ORDER BY id FOR SHARE`, [tenantId, ids])
  if (rows.length !== new Set(ids).size) throw new ErpDomainError('VALIDATION_ERROR', ids.length > 1
    ? 'Escolha duas contas financeiras ativas. Para retirar o saldo de uma conta inativa, reative a conta, transfira e desative de novo.'
    : 'Conta financeira inválida ou inativa.')
}

export async function createManagementOperation(input: ActorInput & {
  resource: string
  values: Record<string, unknown>
  idempotencyKey: string
}) {
  return withTransaction(async (client) => {
    let reconciliationHash: string | undefined
    if (input.resource === 'conciliar-transacao') {
      reconciliationHash = await commercialRequest(client, input.tenantId, input.resource, input.idempotencyKey, input.values)
      const stored = (await client.query(`SELECT metadata->'reconciliationRequests'->$2::text AS request
        FROM erp.transacoes_bancarias WHERE empresa_id=$1 AND (metadata->'reconciliationRequests') ? $2::text LIMIT 1`,
        [input.tenantId, input.idempotencyKey])).rows[0]
      const replay = stored?.request as { hash: string; result: Record<string, unknown> } | undefined
      if (replay) {
        assertCommercialReplay(replay.hash, reconciliationHash)
        // A resposta guardada só vale enquanto a ligação existe: depois de desfeita, dizer "concluída" seria falso.
        const references = movementReferences(input.values) ?? [movementReference(input.values)]
        for (const reference of references) {
          const active = await client.query(`SELECT 1 FROM erp.conciliacoes_bancarias_itens WHERE empresa_id = $1 AND transacao_bancaria_id = $2 AND ${reference.column} = $3 AND desfeito_em IS NULL LIMIT 1`,
            [input.tenantId, requiredId(input.values.transacao_bancaria_id, 'Transação bancária'), reference.id])
          if (!active.rows.length) throw new ErpDomainError('RECONCILIATION_UNDONE', 'Esta conciliação foi feita e depois desfeita. Nada foi gravado agora. Para conciliar de novo, envie o pedido com outra identificação.', 409)
        }
        return replay.result
      }
      await client.query(`SELECT id FROM erp.transacoes_bancarias WHERE empresa_id=$1 AND id=$2 FOR UPDATE`,
        [input.tenantId, requiredId(input.values.transacao_bancaria_id, 'Transação bancária')])
    }
    const rememberReconciliation = async (result: Record<string, unknown>) => {
      await client.query(`UPDATE erp.transacoes_bancarias SET metadata=jsonb_set(metadata, '{reconciliationRequests}',
        coalesce(metadata->'reconciliationRequests','{}'::jsonb) || jsonb_build_object($3::text,$4::jsonb))
        WHERE empresa_id=$1 AND id=$2`, [input.tenantId, Number(input.values.transacao_bancaria_id), input.idempotencyKey,
        JSON.stringify({ hash: reconciliationHash, result })])
      return result
    }
    if (input.resource === 'contratos') return createSalesContract(client,input)
    if (input.resource === 'conciliacao-bancaria') {
      const accountId = requiredId(input.values.conta_financeira_id, 'Conta financeira')
      requireCents(input.values.valor)
      const value = amount(input.values.valor, 'Valor')
      const transactionDate = dateText(input.values.data)!
      exigirRegra(validarDataExtrato({ data: transactionDate, hoje: erpToday() }))
      const type = String(input.values.tipo || 'credito')
      if (!['credito', 'debito'].includes(type)) throw new ErpDomainError('VALIDATION_ERROR', 'Tipo de transação inválido.')
      const description = requiredText(input.values.descricao, 'Descrição'), counterpart = optionalText(input.values.contraparte)
      // CB-41: repetir a mesma identificação nesta conta devolve a linha já gravada só se ela for igual. Nunca altera a original.
      const replay = async () => {
        const row = (await client.query(
          `SELECT id::text, status, data_transacao, tipo, valor, descricao, contraparte FROM erp.transacoes_bancarias
           WHERE empresa_id = $1 AND conta_financeira_id = $2 AND identificador_externo = $3 AND excluido_em IS NULL`,
          [input.tenantId, accountId, input.idempotencyKey])).rows[0]
        if (!row) return null
        if (databaseDateText(row.data_transacao) !== transactionDate || row.tipo !== type || Number(row.valor) !== Number(value)
          || String(row.descricao || '') !== description || String(row.contraparte || '') !== String(counterpart || '')) {
          throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta identificação já foi usada em outra transação do extrato. Nada foi alterado.', 409)
        }
        return { id: row.id, status: row.status }
      }
      const saved = await replay()
      if (saved) return saved
      await requireActiveAccounts(client, input.tenantId, [accountId])
      const transaction = await client.query(
        `INSERT INTO erp.transacoes_bancarias
           (empresa_id, conta_financeira_id, identificador_externo, data_transacao, tipo,
            valor, descricao, contraparte, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)
         ON CONFLICT (empresa_id, conta_financeira_id, identificador_externo)
           WHERE identificador_externo IS NOT NULL AND excluido_em IS NULL
         DO NOTHING
         RETURNING id::text, status`,
        [input.tenantId, accountId, input.idempotencyKey, transactionDate, type, value,
          description, counterpart, input.actorId],
      )
      return transaction.rows[0] ?? await replay()
    }
    if (input.resource === 'conciliar-transacao') {
      const transactionId = requiredId(input.values.transacao_bancaria_id, 'Transação bancária')
      const group = movementReferences(input.values)
      const reference = group ? group[0] : movementReference(input.values)
      const transaction = (await client.query(
        `SELECT * FROM erp.transacoes_bancarias WHERE empresa_id = $1 AND id = $2 AND status = 'pendente' AND excluido_em IS NULL FOR UPDATE`,
        [input.tenantId, transactionId])).rows[0]
      if (!transaction) throw new ErpDomainError('VALIDATION_ERROR', 'Transação bancária pendente não encontrada.')
      const accountId = Number(transaction.conta_financeira_id), transactionDate = databaseDateText(transaction.data_transacao)
      const origin = input.values.origem_conciliacao === 'sugerida' ? 'sugerida' : 'manual'
      if (group) {
        await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: transactionDate })
        return rememberReconciliation(await reconcileGroup(client, { tenantId: input.tenantId, actorId: input.actorId, references: group, origin,
          line: { id: transactionId, accountId, date: transactionDate, direction: transaction.tipo as 'credito' | 'debito', value: Number(transaction.valor) } }))
      }
      const link = (value: number) => createLinks(client, { tenantId: input.tenantId, actorId: input.actorId, transactionId, accountId, date: transactionDate, origin, items: [{ ...reference, value }] })

      // Repasse da maquininha: o crédito no banco confirma a transferência pendente (data e valor do extrato).
      const transfer = reference.column !== 'transferencia_financeira_id' ? null : (await client.query(
        `SELECT * FROM erp.transferencias_financeiras WHERE empresa_id = $1 AND id = $2 AND status = 'pendente' AND excluido_em IS NULL FOR UPDATE`,
        [input.tenantId, reference.id])).rows[0]
      if (transfer) {
        if (transaction.tipo !== 'credito') throw new ErpDomainError('VALIDATION_ERROR', 'Repasse do cartão concilia com crédito no banco.')
        if (Number(transfer.conta_destino_id) !== accountId) throw new ErpDomainError('VALIDATION_ERROR', 'O repasse é para outra conta.')
        const credited = Number(transaction.valor), expected = Number(transfer.valor)
        exigirRegra(validarRepasse({ creditado: credited, previsto: expected, tolerancia: CARD_TRANSFER_TOLERANCE }))
        const partial = await client.query(`SELECT 1 FROM erp.conciliacoes_bancarias_itens WHERE empresa_id = $1 AND transacao_bancaria_id = $2 AND desfeito_em IS NULL LIMIT 1`, [input.tenantId, transactionId])
        if (partial.rows.length) throw new ErpDomainError('VALIDATION_ERROR', 'Esta linha do extrato já tem parte conciliada. Desfaça antes de ligar ao repasse do cartão.')
        await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: transactionDate })
        await concludeCardTransfer(client, { tenantId: input.tenantId, actorId: input.actorId, id: reference.id, date: transactionDate, credited, expected })
        return rememberReconciliation({ id: await link(credited), status: 'concluida', valor_conciliado: credited, diferenca: Math.round((credited - expected) * 100) / 100 })
      }

      const movement = await loadBankMovement(client, input.tenantId, reference, accountId)
      if (!movement) throw new ErpDomainError('VALIDATION_ERROR', reference.column === 'pagamento_id' ? 'Pagamento disponível para conciliação não encontrado.'
        : reference.column === 'adiantamento_id' ? 'Adiantamento disponível para conciliação não encontrado.' : 'Transferência disponível para conciliação não encontrada.')
      if (movement.account !== accountId) throw new ErpDomainError('VALIDATION_ERROR', 'O lançamento e o extrato são de contas diferentes.')
      if (movement.direction !== transaction.tipo) throw new ErpDomainError('VALIDATION_ERROR', 'Crédito deve conciliar com entrada na conta (recebimento) e débito com saída (pagamento).')
      await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: transactionDate })
      const links = (await client.query(
        `SELECT id, conciliacao_id, valor_conciliado, ${reference.column} AS movimento_id FROM erp.conciliacoes_bancarias_itens
         WHERE empresa_id = $1 AND transacao_bancaria_id = $2 AND desfeito_em IS NULL`, [input.tenantId, transactionId])).rows
      const cents = (value: unknown) => Math.round(Number(value) * 100)
      const warning = distantDateWarning(transactionDate, [movement.date])
      // CB-50: com o destino da diferença escolhido, a baixa passa a ter o valor do banco e os dois lados fecham.
      if (input.values.diferenca_em) {
        if (links.length) throw new ErpDomainError('VALIDATION_ERROR', 'Esta linha do extrato já tem parte conciliada. Desfaça antes de lançar a diferença.')
        const value = Number(transaction.valor)
        reference.id = await settleDifference(client, { tenantId: input.tenantId, actorId: input.actorId, transactionId, movement, bankValue: value, field: input.values.diferenca_em })
        return rememberReconciliation({ id: await link(value), status: 'concluida', valor_conciliado: value, pagamento_id: reference.id, diferenca: (cents(value) - cents(movement.value)) / 100, diferenca_em: input.values.diferenca_em, ...(warning ? { aviso: warning } : {}) })
      }
      const available = Math.min(cents(transaction.valor) - links.reduce((sum, row) => sum + cents(row.valor_conciliado), 0), cents(movement.value) - cents(movement.used))
      requireCents(input.values.valor_conciliado)
      const requested = input.values.valor_conciliado == null ? available : cents(amount(input.values.valor_conciliado, 'Valor conciliado'))
      if (available <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'Não existe saldo conciliável entre os movimentos.')
      if (requested > available) throw new ErpDomainError('VALIDATION_ERROR', `O valor passa do que falta conciliar (R$ ${(available / 100).toFixed(2).replace('.', ',')}).`)
      // CB-37: completar a mesma ligação troca a parcial por uma só, com o valor somado (o histórico da anterior fica).
      const previous = links.filter(row => Number(row.movimento_id) === reference.id)
      if (previous.length) await undoLinks(client, { ...input, items: previous as Array<{ id: unknown; conciliacao_id: unknown }> })
      const total = (requested + previous.reduce((sum, row) => sum + cents(row.valor_conciliado), 0)) / 100
      const id = await link(total)
      // O que ficou em aberto de cada lado, para quem conciliou saber que ainda falta alguma coisa.
      const lineLeft = (cents(transaction.valor) - links.reduce((sum, row) => sum + cents(row.valor_conciliado), 0) - requested) / 100, movementLeft = (cents(movement.value) - cents(movement.used) - requested) / 100
      const reais = (value: number) => `R$ ${value.toFixed(2).replace('.', ',')}`
      const open = lineLeft > 0 ? `Ainda faltam ${reais(lineLeft)} desta linha do extrato.` : movementLeft > 0 ? `O extrato fechou, e ainda faltam ${reais(movementLeft)} do lançamento.` : ''
      const notice = [open, warning].filter(Boolean).join(' ')
      return rememberReconciliation({ id, status: 'concluida', valor_conciliado: total, ...(lineLeft > 0 ? { falta_extrato: lineLeft } : {}), ...(movementLeft > 0 ? { falta_lancamento: movementLeft } : {}), ...(notice ? { aviso: notice } : {}) })
    }
    if (input.resource === 'transferencias-financeiras') {
      const originId = requiredId(input.values.conta_origem_id, 'Conta de origem')
      const destinationId = requiredId(input.values.conta_destino_id, 'Conta de destino')
      if (originId === destinationId) throw new ErpDomainError('VALIDATION_ERROR', 'Origem e destino devem ser diferentes.')
      const transferDate = dateText(input.values.data)
      const transferAmount = Number(String(input.values.valor ?? '').trim().replace(',', '.') || NaN)
      if (!Number.isFinite(transferAmount)) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o valor da transferência.')
      exigirRegra(validarTransferencia({ valor: transferAmount, data: transferDate, hoje: erpToday() }))
      const description = optionalText(input.values.descricao)
      await assertErpPeriodOpen(client, { tenantId: input.tenantId, module: 'financeiro', date: transferDate })
      const existing = await client.query(
        `SELECT id::text, conta_origem_id, conta_destino_id, data_transferencia, valor, descricao, status
         FROM erp.transferencias_financeiras
         WHERE empresa_id = $1 AND chave_idempotencia = $2 LIMIT 1`,
        [input.tenantId, input.idempotencyKey],
      )
      if (existing.rows[0]) {
        const row = existing.rows[0]
        if (Number(row.conta_origem_id) !== originId || Number(row.conta_destino_id) !== destinationId
          || databaseDateText(row.data_transferencia) !== transferDate || Number(row.valor) !== transferAmount
          || String(row.descricao || '') !== String(description || '')) {
          throw new ErpDomainError('IDEMPOTENCY_CONFLICT', 'Esta identificação já foi usada em outra transferência.', 409)
        }
        return row
      }
      await requireActiveAccounts(client, input.tenantId, [originId, destinationId])
      const created = await client.query(
        `INSERT INTO erp.transferencias_financeiras
           (empresa_id, conta_origem_id, conta_destino_id, data_transferencia, valor,
            descricao, status, chave_idempotencia, criado_por, atualizado_por)
         VALUES ($1, $2, $3, $4, $5, $6, 'concluida', $7, $8, $8) RETURNING id::text, status`,
        [input.tenantId, originId, destinationId, transferDate,
          transferAmount, description, input.idempotencyKey, input.actorId],
      )
      return created.rows[0]
    }
    throw new ErpDomainError('NOT_FOUND', 'Operação gerencial desconhecida.', 404)
  })
}

export async function processDueSalesContracts(input: ActorInput & { until?: string }) {
  return generateContractSales(input)
}
