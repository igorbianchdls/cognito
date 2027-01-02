import { runQuery, withTransaction } from '@/lib/postgres'
import { ErpDomainError } from '../../shared/erpErrors'
import { createErpEntityWithClient, shiftDate, recurrenceFailure, recurrenceOccurrenceIndex, type RecurrenceFailure } from '../core/repository'
import { assertErpPeriodOpen } from '../contabilidade/periodRepository'
import { exigirRegra } from '../core/exigirRegra'
import { validarOcorrencia } from '../../regras/recorrencias'
import { erpDateSchema } from '@/products/erp/shared/erpTransport'

function day(value: unknown) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10)
}

export async function processPurchaseRecurrences(input: {
  tenantId: number
  actorId: number
  throughDate: string
}) {
  const through = erpDateSchema.parse(input.throughDate)
  return withTransaction(async (client) => {
    const recurrences = await client.query(
      `SELECT * FROM erp.compras_recorrencias WHERE empresa_id=$1 AND ativa AND excluido_em IS NULL AND proxima_competencia<=$2 ORDER BY proxima_competencia,id LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [input.tenantId, through],
    )
    const generated: Array<{ recurrenceId: string; purchaseId: string; date: string }> = []
    const failures: RecurrenceFailure[] = []
    // RC-04: uma recorrência com problema (modelo cancelado, mês fechado) não impede as outras.
    for (const r of recurrences.rows) {
      if (generated.length >= 50) break
      let competence: string | null = day(r.proxima_competencia), done = 0
      const before = generated.length
      await client.query('SAVEPOINT recurrence')
      try {
      const model = (
        await client.query(
          `SELECT * FROM erp.compras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL AND status<>'cancelada'`,
          [input.tenantId, r.compra_modelo_id],
        )
      ).rows[0]
      if (!model)
        throw new ErpDomainError(
          'RECURRENCE_MODEL_MISSING',
          `Recorrência ${r.id}: compra modelo indisponível.`,
          422,
        )
      const items = (
        await client.query(
          `SELECT produto_id,servico_id,descricao,detalhes,unidade,quantidade,valor_unitario,percentual_desconto,valor_desconto FROM erp.compras_itens WHERE empresa_id=$1 AND compra_id=$2 AND excluido_em IS NULL ORDER BY id`,
          [input.tenantId, model.id],
        )
      ).rows
      const forecasts = (
        await client.query(
          `SELECT numero_parcela,descricao,data_vencimento,valor,conta_financeira_id,metodo_pagamento_id FROM erp.compras_parcelas_previstas WHERE empresa_id=$1 AND compra_id=$2 AND excluido_em IS NULL ORDER BY numero_parcela`,
          [input.tenantId, model.id],
        )
      ).rows
      const start = day(r.inicio_em),
        frequency = String(r.frequencia),
        interval = Number(r.intervalo),
        max = r.termino_tipo === 'ocorrencias' ? Number(r.quantidade_ocorrencias) : Infinity
      let next = day(r.proxima_competencia),
        index = recurrenceOccurrenceIndex(start, next, frequency, interval)
      let blocked = false
      while (
        next <= through &&
        index < max &&
        (!r.termino_em || next <= day(r.termino_em)) &&
        generated.length < 50
      ) {
        competence = next
        await client.query('SAVEPOINT recurrence_occurrence')
        try {
        const existing = (
          await client.query(
            `SELECT compra_id FROM erp.compras_recorrencias_geracoes WHERE empresa_id=$1 AND recorrencia_id=$2 AND competencia=$3`,
            [input.tenantId, r.id, next],
          )
        ).rows[0]
        if (!existing) {
          // RC-02 (antes no banco, BD-44): recorrência ativa, competência no período e no calendário, dentro da quantidade.
          exigirRegra(validarOcorrencia({ ativa: Boolean(r.ativa) && r.excluido_em == null, inicio: start,
            termino: r.termino_em ? day(r.termino_em) : null, quantidadeOcorrencias: Number.isFinite(max) ? max : null,
            frequencia: frequency, intervalo: interval, competencia: next }))
          await assertErpPeriodOpen(client, {
            tenantId: input.tenantId,
            module: 'compras',
            date: next,
          })
          if (model.gera_financeiro)
            await assertErpPeriodOpen(client, {
              tenantId: input.tenantId,
              module: 'financeiro',
              date: next,
            })
          const shift = (v: unknown) => {
            const offset = Math.round(
              (Date.parse(day(v)) - Date.parse(day(model.data_compra))) / 86400000,
            )
            return new Date(Date.parse(next) + offset * 86400000).toISOString().slice(0, 10)
          }
          const purchase = await createErpEntityWithClient(client, {
            tenantId: input.tenantId,
            actorId: input.actorId,
            entityId: 'pedidos-compra',
            aceitaInativos: true,
            idempotencyKey: `compra-recorrente:${r.id}:${next}`,
            values: {
              ...model,
              numero: `REC-${r.id}-${next}`,
              tipo_movimento: 'pedido_compra',
              data_compra: next,
              data_competencia: next,
              data_prevista_entrega: model.data_prevista_entrega
                ? shift(model.data_prevista_entrega)
                : null,
              itens: items,
              parcelas: forecasts.map((p) => ({ ...p, data_vencimento: shift(p.data_vencimento) })),
            },
          })
          await client.query(
            `INSERT INTO erp.compras_recorrencias_geracoes(empresa_id,recorrencia_id,compra_id,competencia,criado_por,atualizado_por) VALUES($1,$2,$3,$4,$5,$5)`,
            [input.tenantId, r.id, purchase.id, next, input.actorId],
          )
          generated.push({
            recurrenceId: String(r.id),
            purchaseId: String(purchase.id),
            date: next,
          })
        }
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT recurrence_occurrence')
          failures.push(recurrenceFailure(r, `Compra recorrente ${model.numero || r.id}`, next, error))
          blocked = true
        }
        await client.query('RELEASE SAVEPOINT recurrence_occurrence')
        if (blocked) break
        done++
        index++
        next = shiftDate(start, frequency, interval, index)
      }
      if (blocked && !done) { await client.query('RELEASE SAVEPOINT recurrence'); continue }
      const ended = index >= max || Boolean(r.termino_em && next > day(r.termino_em))
      await client.query(
        `UPDATE erp.compras_recorrencias SET proxima_competencia=$3,ativa=$4,atualizado_por=$5 WHERE empresa_id=$1 AND id=$2`,
        [input.tenantId, r.id, ended ? null : next, !ended, input.actorId],
      )
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT recurrence')
        generated.length = before
        failures.push(recurrenceFailure(r, `Compra recorrente ${r.id}`, competence, error))
      }
      await client.query('RELEASE SAVEPOINT recurrence')
    }
    return { generated, total: generated.length, falhas: failures }
  })
}

export async function listFinancialRecurrences(tenantId: number, page = 1) {
  const offset = (Math.max(1, Math.min(10000, Math.floor(page) || 1)) - 1) * 30
  const financial = await runQuery(
    `SELECT id::text,tipo,metadata->>'descricao' AS descricao,inicio_em,termino_tipo,termino_em,quantidade_ocorrencias,frequencia,intervalo,proxima_competencia,gerado_ate,ativa,pausada_em,encerrada_em,atualizado_em FROM erp.recorrencias_financeiras WHERE empresa_id=$1 AND excluido_em IS NULL ORDER BY id DESC LIMIT 31 OFFSET $2`,
    [tenantId, offset],
  )
  return { financial: financial.slice(0,30), hasMore: financial.length > 30 }
}

export async function listRecurrenceHistory(tenantId: number, page = 1) {
  const offset = (Math.max(1, Math.min(10000, Math.floor(page) || 1)) - 1) * 30
  const financialPage = await listFinancialRecurrences(tenantId, page)
  const purchases = await runQuery(
    `SELECT id::text,compra_modelo_id::text,inicio_em,termino_tipo,termino_em,quantidade_ocorrencias,frequencia,intervalo,proxima_competencia,ativa FROM erp.compras_recorrencias WHERE empresa_id=$1 AND excluido_em IS NULL ORDER BY id DESC LIMIT 31 OFFSET $2`,
    [tenantId, offset],
  )
  const occurrences = await runQuery(
    `SELECT id::text,recorrencia_financeira_id::text AS recorrencia_id,'receber' AS lado,data_competencia,status FROM erp.contas_receber WHERE empresa_id=$1 AND recorrencia_financeira_id IS NOT NULL
    UNION ALL SELECT id::text,recorrencia_financeira_id::text,'pagar',data_competencia,status FROM erp.contas_pagar WHERE empresa_id=$1 AND recorrencia_financeira_id IS NOT NULL ORDER BY data_competencia DESC,id DESC LIMIT 31 OFFSET $2`,
    [tenantId, offset],
  )
  const purchaseOccurrences = await runQuery(
    `SELECT id::text,recorrencia_id::text,compra_id::text,competencia,criado_em FROM erp.compras_recorrencias_geracoes WHERE empresa_id=$1 ORDER BY criado_em DESC,id DESC LIMIT 31 OFFSET $2`,
    [tenantId, offset],
  )
  const contracts = await runQuery(
    `SELECT id::text,contrato_id::text,venda_id::text,periodo_inicio,periodo_fim,status,processado_em FROM erp.contratos_vendas_geracoes WHERE empresa_id=$1 ORDER BY criado_em DESC,id DESC LIMIT 31 OFFSET $2`,
    [tenantId, offset],
  )
  return {
    financial: financialPage.financial,
    purchases: purchases.slice(0, 30),
    occurrences: occurrences.slice(0, 30),
    purchaseOccurrences: purchaseOccurrences.slice(0, 30),
    contracts: contracts.slice(0, 30),
    hasMore: financialPage.hasMore || [purchases, occurrences, purchaseOccurrences, contracts].some(
      (r) => r.length > 30,
    ),
  }
}

export async function changeFinancialRecurrence(input: {
  tenantId: number
  actorId: number
  id: string
  action: string
  expectedUpdatedAt: string
  values?: { descricao: string; termino_tipo: 'data' | 'ocorrencias' | 'indeterminado'; termino_em?: string; quantidade_ocorrencias?: number }
}) {
  if (!/^[1-9]\d*$/.test(input.id) || !['editar', 'pausar', 'retomar', 'encerrar'].includes(input.action))
    throw new ErpDomainError('VALIDATION_ERROR', 'Ação de recorrência inválida.', 422)
  return withTransaction(async (client) => {
    const rows = await client.query(
      `SELECT * FROM erp.recorrencias_financeiras WHERE empresa_id=$1 AND id=$2 AND excluido_em IS NULL FOR UPDATE`,
      [input.tenantId, input.id],
    )
    const row = rows.rows[0]
    if (!row) throw new ErpDomainError('NOT_FOUND', 'Recorrência não encontrada.', 404)
    const updatedAt =
      row.atualizado_em instanceof Date
        ? row.atualizado_em.getTime()
        : Date.parse(String(row.atualizado_em))
    if (updatedAt !== Date.parse(input.expectedUpdatedAt))
      throw new ErpDomainError(
        'VERSION_CONFLICT',
        'A recorrência mudou. Atualize antes de continuar.',
        409,
      )
    if (row.encerrada_em)
      throw new ErpDomainError(
        'VALIDATION_ERROR',
        'Recorrência encerrada não pode ser alterada.',
        422,
      )
    if (input.action === 'editar') {
      const v = input.values
      if (!v || !v.descricao.trim() || v.descricao.trim().length > 200 || !['data', 'ocorrencias', 'indeterminado'].includes(v.termino_tipo))
        throw new ErpDomainError('VALIDATION_ERROR', 'Confira a descrição e o término da recorrência.', 422)
      const next = row.proxima_competencia ? day(row.proxima_competencia) : null
      const end = v.termino_tipo === 'data' ? erpDateSchema.parse(v.termino_em) : null
      const count = v.termino_tipo === 'ocorrencias' ? Number(v.quantidade_ocorrencias) : null
      const nextIndex = next ? recurrenceOccurrenceIndex(day(row.inicio_em), next, String(row.frequencia), Number(row.intervalo)) : 0
      if (!next || (end && end < next) || (count !== null && (!Number.isInteger(count) || count < 1 || count > 366 || count <= nextIndex)))
        throw new ErpDomainError('VALIDATION_ERROR', 'O término deve incluir a próxima ocorrência. Para impedir novos lançamentos, encerre a recorrência.', 422)
      const result = await client.query(`UPDATE erp.recorrencias_financeiras SET
        metadata=jsonb_set(jsonb_set(metadata,'{descricao}',to_jsonb($3::text)), '{modelo,descricao}',to_jsonb($3::text)),
        termino_tipo=$4,termino_em=$5,quantidade_ocorrencias=$6,atualizado_por=$7
        WHERE empresa_id=$1 AND id=$2 RETURNING id::text,atualizado_em`,
        [input.tenantId, input.id, v.descricao.trim(), v.termino_tipo, end, count, input.actorId])
      return result.rows[0]
    }
    if (input.action === 'retomar' && (!row.pausada_em || !row.proxima_competencia))
      throw new ErpDomainError('VALIDATION_ERROR', 'Não há ocorrência pausada para retomar.', 422)
    if (input.action === 'pausar' && !row.ativa)
      throw new ErpDomainError(
        'VALIDATION_ERROR',
        'Somente recorrências ativas podem ser pausadas.',
        422,
      )
    const result = await client.query(
      `UPDATE erp.recorrencias_financeiras SET ativa=($3='retomar'),
      pausada_em=CASE WHEN $3='pausar' THEN now() WHEN $3='retomar' THEN NULL ELSE pausada_em END,
      encerrada_em=CASE WHEN $3='encerrar' THEN now() ELSE NULL END,
      proxima_competencia=CASE WHEN $3='encerrar' THEN NULL ELSE proxima_competencia END,atualizado_por=$4
      WHERE empresa_id=$1 AND id=$2 RETURNING id::text,ativa,pausada_em,encerrada_em,proxima_competencia,atualizado_em`,
      [input.tenantId, input.id, input.action, input.actorId],
    )
    return result.rows[0]
  })
}
