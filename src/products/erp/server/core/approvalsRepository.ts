// Aprovações de pagamento, compra e desconto. Os pedidos de pagamento e compra nascem no banco (gatilhos em
// contas_pagar e compras, conforme o limite da empresa); o de desconto nasce na venda salva com "pedir liberação".
// As travas (baixa, confirmação da compra e da venda) também ficam no banco: ver 20261213100000_erp_aprovacoes.sql.
import { z } from 'zod'
import { runQuery, withTransaction, type SQLClient } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  return ctx
}
const money = (value: unknown) => value == null ? null : Number(value)

export const approvalConfigSchema = z.object({
  pagamento_limite: z.number().positive().max(1e12).nullable(),
  compra_limite: z.number().positive().max(1e12).nullable(),
}).strict()
export const approvalDecisionSchema = z.object({
  decisao: z.enum(['aprovar', 'recusar']),
  observacao: z.string().trim().max(500).optional(),
}).strict()
export const approvalFiltersSchema = z.object({
  status: z.enum(['pendente', 'aprovada', 'recusada', 'cancelada', 'todas']).default('pendente'),
  tipo: z.enum(['pagamento', 'compra', 'desconto']).optional(),
}).strict()

const LINKS: Record<string, string> = { pagamento: '/erp/financeiro/contas-a-pagar', compra: '/erp/compras/pedidos-compra', desconto: '/erp/vendas/todas-vendas' }
function publicApproval(row: Row, actor: number) {
  return {
    id: String(row.id), tipo: String(row.tipo), documento_id: String(row.documento_id), valor: Number(row.valor), descricao: String(row.descricao),
    motivo: row.motivo ?? null, status: String(row.status), detalhes: row.detalhes ?? {}, solicitado_em: row.solicitado_em, decidido_em: row.decidido_em ?? null,
    observacao: row.observacao ?? null, solicitado_por: row.solicitado_por == null ? null : String(row.solicitado_por), decidido_por: row.decidido_por == null ? null : String(row.decidido_por),
    pedido_por_voce: row.solicitado_por != null && Number(row.solicitado_por) === actor, link: LINKS[String(row.tipo)] ?? null,
  }
}

export async function listApprovals(company: number, filters: z.infer<typeof approvalFiltersSchema>) {
  const ctx = context(company)
  const params: unknown[] = [company]
  const where = ['empresa_id = $1']
  if (filters.status !== 'todas') { params.push(filters.status); where.push(`status = $${params.length}`) }
  if (filters.tipo) { params.push(filters.tipo); where.push(`tipo = $${params.length}`) }
  const [rows, config, counts] = await Promise.all([
    runQuery<Row>(`SELECT * FROM erp.aprovacoes WHERE ${where.join(' AND ')} ORDER BY solicitado_em DESC, id DESC LIMIT 300`, params),
    runQuery<Row>('SELECT pagamento_limite, compra_limite, atualizado_em FROM erp.aprovacoes_config WHERE empresa_id = $1', [company]),
    runQuery<Row>(`SELECT status, count(*)::int AS total FROM erp.aprovacoes WHERE empresa_id = $1 GROUP BY status`, [company]),
  ])
  return {
    records: rows.map(row => publicApproval(row, ctx.userId)),
    config: { pagamento_limite: money(config[0]?.pagamento_limite), compra_limite: money(config[0]?.compra_limite), atualizado_em: config[0]?.atualizado_em ?? null },
    totais: Object.fromEntries(counts.map(row => [String(row.status), Number(row.total)])),
  }
}

export async function saveApprovalConfig(company: number, actor: number, input: z.infer<typeof approvalConfigSchema>) {
  context(company, actor)
  const [row] = await runQuery<Row>(`INSERT INTO erp.aprovacoes_config(empresa_id, pagamento_limite, compra_limite, atualizado_por) VALUES ($1, $2, $3, $4)
    ON CONFLICT (empresa_id) DO UPDATE SET pagamento_limite = EXCLUDED.pagamento_limite, compra_limite = EXCLUDED.compra_limite, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por
    RETURNING pagamento_limite, compra_limite, atualizado_em`, [company, input.pagamento_limite, input.compra_limite, actor])
  return { config: { pagamento_limite: money(row.pagamento_limite), compra_limite: money(row.compra_limite), atualizado_em: row.atualizado_em } }
}

/** Aprova ou recusa um pedido pendente. Quem pediu não decide o próprio pedido. */
export async function decideApproval(company: number, actor: number, id: number, input: z.infer<typeof approvalDecisionSchema>) {
  context(company, actor)
  return withTransaction(async client => {
    const current = (await client.query('SELECT * FROM erp.aprovacoes WHERE empresa_id = $1 AND id = $2 FOR UPDATE', [company, id])).rows[0] as Row | undefined
    if (!current) throw new ErpDomainError('NOT_FOUND', 'Pedido de aprovação não encontrado.', 404)
    if (current.status !== 'pendente') throw new ErpDomainError('INVALID_STATE', 'Este pedido já foi decidido ou cancelado.', 409, undefined, 'refresh')
    if (current.solicitado_por != null && Number(current.solicitado_por) === actor) throw new ErpDomainError('SELF_APPROVAL', 'Quem pediu não pode aprovar ou recusar o próprio pedido. Outra pessoa com acesso às configurações precisa decidir.', 403)
    const status = input.decisao === 'aprovar' ? 'aprovada' : 'recusada'
    const row = (await client.query(`UPDATE erp.aprovacoes SET status = $3, decidido_por = $4, decidido_em = now(), observacao = $5 WHERE empresa_id = $1 AND id = $2 RETURNING *`,
      [company, id, status, actor, input.observacao || null])).rows[0] as Row
    return { record: publicApproval(row, actor) }
  })
}

/** Situação da aprovação de um documento, para as telas mostrarem o selo e o motivo. */
export async function approvalFor(company: number, tipo: 'pagamento' | 'compra' | 'desconto', documentId: number) {
  const ctx = context(company)
  const [row] = await runQuery<Row>(`SELECT * FROM erp.aprovacoes WHERE empresa_id = $1 AND tipo = $2 AND documento_id = $3 ORDER BY id DESC LIMIT 1`, [company, tipo, documentId])
  return row ? publicApproval(row, ctx.userId) : null
}

/**
 * Desconto acima do limite do vendedor: em vez de recusar, a venda fica em rascunho com o pedido de liberação.
 * Desconto dentro do limite cancela o pedido pendente que houver.
 */
export async function syncDiscountApproval(client: SQLClient, company: number, actor: number, saleId: number,
  pending: { percentual: number; maximo: number; motivo?: string | null; numero?: string | null } | null) {
  if (!pending) {
    await client.query(`UPDATE erp.aprovacoes SET status = 'cancelada', observacao = 'Desconto voltou ao limite do vendedor.'
      WHERE empresa_id = $1 AND tipo = 'desconto' AND documento_id = $2 AND status = 'pendente'`, [company, saleId])
    return
  }
  const active = (await client.query(`SELECT id, valor, status FROM erp.aprovacoes WHERE empresa_id = $1 AND tipo = 'desconto' AND documento_id = $2 AND status IN ('pendente','aprovada')`,
    [company, saleId])).rows[0] as Row | undefined
  if (active && active.status === 'aprovada' && Number(active.valor) + 1e-6 >= pending.percentual) return
  if (active) await client.query(`UPDATE erp.aprovacoes SET status = 'cancelada', observacao = 'Desconto da venda mudou.' WHERE empresa_id = $1 AND id = $2`, [company, active.id])
  await client.query(`INSERT INTO erp.aprovacoes(empresa_id, tipo, documento_id, valor, descricao, motivo, detalhes, solicitado_por)
    VALUES ($1, 'desconto', $2, $3, $4, $5, $6::jsonb, $7)`,
  [company, saleId, pending.percentual, `Desconto de ${pending.percentual.toFixed(2)}% na venda ${pending.numero ?? saleId}`, pending.motivo || null,
    JSON.stringify({ desconto_percentual: pending.percentual, desconto_maximo_percentual: pending.maximo }), actor])
}
