import { runWithErpTransactionClient, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

import { reverseErpPayment, settlePayableInstallment, settleReceivableInstallment } from './receivablesPayablesRepository'
import type { BankMovement } from './reconciliationLinks'

/** Onde vai a diferença entre o extrato e a baixa, conforme o sentido. */
const FIELDS = ['juros', 'multa', 'desconto', 'taxa'] as const
type DifferenceField = typeof FIELDS[number]
/** Diferença maior que 20% do lançamento quase sempre é o lançamento errado. */
const LIMIT = 0.2
const KEY = /^diferenca:(\d+):(juros|multa|desconto|taxa):(\d+):/
type Actor = { tenantId: number; actorId: number }

/** Baixa registrada não muda: a anterior é estornada e outra igual é registrada, na mesma data, com o campo ajustado. */
async function replacePayment(client: SQLClient, input: Actor & { id: number; field: DifferenceField; cents: number; transactionId: number; reason: string; marked: boolean }) {
  const { tenantId, actorId } = input
  const payment = (await client.query(
    `SELECT p.*, p.data_pagamento::text AS dia, c.tipo AS conta_tipo FROM erp.pagamentos p JOIN erp.contas_financeiras c ON c.empresa_id = p.empresa_id AND c.id = p.conta_financeira_id
     WHERE p.empresa_id = $1 AND p.id = $2 FOR UPDATE OF p`, [tenantId, input.id])).rows[0]
  if (!payment || payment.conta_tipo === 'maquininha') throw new ErpDomainError('VALIDATION_ERROR', 'Recebimento no cartão não aceita diferença: a taxa é calculada pelo ERP.', 422)
  const settle = payment.tipo === 'receber' ? settleReceivableInstallment : settlePayableInstallment
  // O estorno e a nova baixa entram na mesma transação da conciliação.
  const inside = <T,>(run: () => Promise<T>) => runWithErpTransactionClient(client, run)
  await inside(() => reverseErpPayment({ tenantId, actorId, id: String(input.id), idempotencyKey: crypto.randomUUID(), reason: input.reason }))
  const number = (field: string) => Number(payment[field] || 0)
  const values = {
    valor: number('valor'), juros: number('juros'), multa: number('multa'), desconto: number('desconto'), taxa: number('taxa'),
    conta_financeira_id: payment.conta_financeira_id, metodo_pagamento_id: payment.metodo_pagamento_id, data_pagamento: payment.dia, origem: payment.origem,
  }
  values[input.field] = (Math.round(values[input.field] * 100) + input.cents) / 100
  // A identificação guarda o ajuste, para desfazer a conciliação devolver a baixa como era.
  const idempotencyKey = input.marked ? `diferenca:${input.transactionId}:${input.field}:${Math.abs(input.cents)}:${crypto.randomUUID()}` : crypto.randomUUID()
  const result = await inside(() => settle({ tenantId, actorId, id: String(payment.tipo === 'receber' ? payment.conta_receber_parcela_id : payment.conta_pagar_parcela_id), idempotencyKey, values }))
  return Number(result.payment.id)
}

/**
 * CB-50: o banco movimentou um valor um pouco diferente do que foi baixado. A baixa é refeita com a diferença em juros,
 * multa, desconto ou taxa, e a linha e o pagamento fecham juntos. Devolve a nova baixa.
 */
export async function settleDifference(client: SQLClient, input: Actor & { transactionId: number; movement: BankMovement; bankValue: number; field: unknown }) {
  const { movement } = input, field = String(input.field) as DifferenceField
  const fail = (message: string): never => { throw new ErpDomainError('VALIDATION_ERROR', message, 422) }
  if (!FIELDS.includes(field)) fail('Escolha onde lançar a diferença: juros, multa, desconto ou taxa.')
  if (movement.column !== 'pagamento_id') fail('Só recebimento e pagamento aceitam diferença de valor. Corrija o valor do adiantamento ou da transferência.')
  if (movement.used > 0) fail('Este lançamento já tem parte conciliada. Desfaça a parte anterior para lançar a diferença.')
  const cents = Math.round(input.bankValue * 100) - Math.round(movement.value * 100)
  if (!cents) return movement.id
  const receiving = movement.direction === 'credito'
  const adds = field === 'juros' || field === 'multa' || (field === 'taxa' && !receiving)
  if (adds !== cents > 0) fail(receiving
    ? cents > 0 ? 'O banco creditou mais que o recebimento: lance a diferença como juros ou multa.' : 'O banco creditou menos que o recebimento: lance a diferença como taxa ou desconto.'
    : cents > 0 ? 'O banco debitou mais que o pagamento: lance a diferença como juros, multa ou taxa.' : 'O banco debitou menos que o pagamento: lance a diferença como desconto.')
  if (Math.abs(cents) > movement.value * 100 * LIMIT) fail(`A diferença de R$ ${(Math.abs(cents) / 100).toFixed(2).replace('.', ',')} passa de ${LIMIT * 100}% do lançamento. Confira se é o lançamento certo; se for, estorne a baixa e registre com o valor correto.`)
  return replacePayment(client, { ...input, id: movement.id, field, cents: Math.abs(cents), reason: 'Diferença de valor na conciliação com o extrato', marked: true })
}

/** Ao desfazer a conciliação, a baixa volta ao valor que tinha antes da diferença. */
export async function revertDifferences(client: SQLClient, input: Actor & { transactionId: number; paymentIds: number[] }) {
  if (!input.paymentIds.length) return
  const rows = (await client.query(
    `SELECT id, chave_idempotencia FROM erp.pagamentos WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND estornado_em IS NULL AND chave_idempotencia LIKE 'diferenca:%' ORDER BY id`, [input.tenantId, input.paymentIds])).rows
  for (const row of rows) {
    const mark = KEY.exec(String(row.chave_idempotencia))
    if (!mark || Number(mark[1]) !== input.transactionId) continue
    await replacePayment(client, { ...input, id: Number(row.id), field: mark[2] as DifferenceField, cents: -Number(mark[3]), reason: 'Conciliação desfeita: a diferença saiu da baixa', marked: false })
  }
}
