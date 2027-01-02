import type { SQLClient } from '@/lib/postgres'
import { validarRepasse } from '@/products/erp/regras/contas-bancarias'
import { exigirRegra } from '@/products/erp/server/core/exigirRegra'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

import { CARD_TRANSFER_TOLERANCE, concludeCardTransfer, createLinks, distantDateWarning, loadBankMovement, movementReference, type MovementColumn } from './reconciliationLinks'

type Reference = { column: MovementColumn; id: number }
const MAXIMUM = 100
const fail = (message: string): never => { throw new ErpDomainError('VALIDATION_ERROR', message, 422) }
const cents = (value: number) => Math.round(Number(value) * 100)
const reais = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** `movimentos`: vários lançamentos para uma linha do extrato, no mesmo formato de `pagamento_id` (`12`, `transferencia:34`). Nulo quando não veio. */
export function movementReferences(values: Record<string, unknown>): Reference[] | null {
  if (values.movimentos === undefined || values.movimentos === null) return null
  const list = Array.isArray(values.movimentos) ? values.movimentos : []
  if (!list.length || list.length > MAXIMUM) fail(`Escolha de 1 a ${MAXIMUM} lançamentos para esta linha do extrato.`)
  const references = list.map(item => movementReference({ pagamento_id: item }))
  if (new Set(references.map(item => `${item.column}:${item.id}`)).size !== references.length) fail('O mesmo lançamento foi escolhido duas vezes.')
  return references
}

/**
 * CB-51: uma linha do extrato que é a soma de vários lançamentos. Repasses do cartão: o banco soma as vendas do dia, e a
 * tolerância de 5% vale sobre a soma; a diferença é dividida entre eles. Recebimentos, pagamentos, adiantamentos e
 * transferências: cada um entra pelo que falta conciliar, e a soma não pode passar da linha.
 */
export async function reconcileGroup(client: SQLClient, input: {
  tenantId: number; actorId: number; references: Reference[]; origin: 'sugerida' | 'manual'
  line: { id: number; accountId: number; date: string; direction: 'credito' | 'debito'; value: number }
}) {
  const { line, references } = input
  const ids = references.filter(item => item.column === 'transferencia_financeira_id').map(item => item.id)
  const transfers = ids.length ? (await client.query(
    `SELECT id::int, conta_destino_id::int AS conta, valor::float8 AS valor, data_transferencia::text AS data FROM erp.transferencias_financeiras
     WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND status = 'pendente' AND pagamento_origem_id IS NOT NULL AND excluido_em IS NULL ORDER BY id FOR UPDATE`, [input.tenantId, ids])).rows as Array<{ id: number; conta: number; valor: number; data: string }> : []
  const linked = cents(Number((await client.query(
    'SELECT coalesce(sum(valor_conciliado), 0) AS valor FROM erp.conciliacoes_bancarias_itens WHERE empresa_id = $1 AND transacao_bancaria_id = $2 AND desfeito_em IS NULL', [input.tenantId, line.id])).rows[0].valor))
  const save = (items: Array<Reference & { value: number }>) => createLinks(client, { tenantId: input.tenantId, actorId: input.actorId, transactionId: line.id, accountId: line.accountId, date: line.date, origin: input.origin, items })

  if (transfers.length) {
    if (transfers.length !== references.length) fail('Repasse do cartão previsto só se junta com outros repasses previstos.')
    if (line.direction !== 'credito') fail('Repasse do cartão concilia com crédito no banco.')
    if (transfers.some(item => Number(item.conta) !== line.accountId)) fail('Um dos repasses é para outra conta.')
    if (linked) fail('Esta linha do extrato já tem parte conciliada. Desfaça antes de ligar aos repasses do cartão.')
    const expected = transfers.reduce((sum, item) => sum + cents(item.valor), 0), credited = cents(line.value)
    exigirRegra(validarRepasse({ creditado: credited / 100, previsto: expected / 100, tolerancia: CARD_TRANSFER_TOLERANCE }))
    // Divide o crédito na proporção do previsto; o centavo que sobra fica no último.
    let left = credited
    const items: Array<Reference & { value: number }> = []
    for (const [index, item] of transfers.entries()) {
      const value = index === transfers.length - 1 ? left : Math.round(credited * cents(item.valor) / expected)
      left -= value
      await concludeCardTransfer(client, { tenantId: input.tenantId, actorId: input.actorId, id: Number(item.id), date: line.date, credited: value / 100, expected: Number(item.valor) })
      items.push({ column: 'transferencia_financeira_id', id: Number(item.id), value: value / 100 })
    }
    return { id: await save(items), status: 'concluida', valor_conciliado: credited / 100, diferenca: (credited - expected) / 100, lancamentos: items.length }
  }

  const items: Array<Reference & { value: number }> = [], dates: string[] = []
  // Ordem fixa das travas: dois pedidos ao mesmo tempo não se esperam em círculo.
  for (const reference of [...references].sort((a, b) => a.column.localeCompare(b.column) || a.id - b.id)) {
    const movement = await loadBankMovement(client, input.tenantId, reference, line.accountId)
    if (!movement) throw new ErpDomainError('VALIDATION_ERROR', `O lançamento #${reference.id} não está disponível para conciliação.`, 422)
    if (movement.account !== line.accountId) fail(`O lançamento #${reference.id} e o extrato são de contas diferentes.`)
    if (movement.direction !== line.direction) fail('Crédito deve conciliar com entrada na conta (recebimento) e débito com saída (pagamento).')
    const value = cents(movement.value) - cents(movement.used)
    if (value <= 0) fail(`O lançamento #${reference.id} já está todo conciliado.`)
    items.push({ ...reference, value: value / 100 }); dates.push(movement.date)
  }
  const total = items.reduce((sum, item) => sum + cents(item.value), 0), missing = cents(line.value) - linked
  if (total > missing) fail(`Os lançamentos somam ${reais(total / 100)}, e faltam ${reais(missing / 100)} nesta linha do extrato. Tire algum deles.`)
  const already = (await client.query(
    `SELECT ${['pagamento_id', 'adiantamento_id', 'transferencia_financeira_id'].join(', ')} FROM erp.conciliacoes_bancarias_itens WHERE empresa_id = $1 AND transacao_bancaria_id = $2 AND desfeito_em IS NULL`, [input.tenantId, line.id])).rows
  if (items.some(item => already.some(row => Number(row[item.column]) === item.id))) fail('Um dos lançamentos já está ligado em parte a esta linha. Complete a ligação dele sozinho ou desfaça antes.')
  const warning = distantDateWarning(line.date, dates), left = (missing - total) / 100
  const notice = [left > 0 ? `Ainda faltam ${reais(left)} desta linha do extrato.` : '', warning].filter(Boolean).join(' ')
  return { id: await save(items), status: 'concluida', valor_conciliado: total / 100, lancamentos: items.length, ...(left > 0 ? { falta_extrato: left } : {}), ...(notice ? { aviso: notice } : {}) }
}
