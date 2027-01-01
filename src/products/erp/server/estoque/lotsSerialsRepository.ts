// Lotes (saldo, validade, reclassificação) e números de série (cadastro de unidades já em estoque, venda e baixa).
// O movimento automático por lote/série fica no banco: ver 20261213110000_erp_lotes_series.sql.
import { z } from 'zod'
import { runQuery, withTransaction } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida.')
const DEFAULT_ALERT_DAYS = 30

export const lotFiltersSchema = z.object({
  produto_id: z.coerce.number().int().positive().optional(),
  situacao: z.enum(['todos', 'vencidos', 'vencendo', 'sem_lote']).default('todos'),
  q: z.string().trim().max(100).optional(),
}).strict()
export const lotReclassifySchema = z.object({
  lote_id: z.coerce.number().int().positive(),
  lote_destino: z.string().trim().min(1).max(60),
  validade: isoDate.nullable().optional(),
  quantidade: z.number().positive().max(1e12),
}).strict()
export const lotValiditySchema = z.object({ validade: isoDate.nullable(), fabricacao: isoDate.nullable().optional() }).strict()

export async function listLots(company: number, filters: z.infer<typeof lotFiltersSchema>) {
  context(company)
  const params: unknown[] = [company, DEFAULT_ALERT_DAYS]
  const where = ['l.empresa_id = $1', 'l.quantidade <> 0']
  if (filters.produto_id) { params.push(filters.produto_id); where.push(`l.produto_id = $${params.length}`) }
  if (filters.q) { params.push(`%${filters.q}%`); where.push(`(p.nome ILIKE $${params.length} OR l.lote ILIKE $${params.length} OR p.codigo ILIKE $${params.length})`) }
  const rows = await runQuery<Row>(`
    SELECT l.id, l.produto_id, p.nome AS produto, p.codigo, p.unidade_medida, l.local_estoque_id, le.nome AS local, l.lote, l.validade::text, l.fabricacao::text, l.quantidade,
      (l.validade - erp.hoje()) AS dias_para_vencer, coalesce(p.dias_alerta_validade, $2) AS dias_alerta
    FROM erp.lotes_estoque l
    JOIN erp.produtos p ON p.empresa_id = l.empresa_id AND p.id = l.produto_id
    LEFT JOIN erp.locais_estoque le ON le.empresa_id = l.empresa_id AND le.id = l.local_estoque_id
    WHERE ${where.join(' AND ')}
    ORDER BY l.validade NULLS LAST, p.nome, l.lote LIMIT 1000`, params)
  const records = rows.map(row => {
    const days = row.dias_para_vencer == null ? null : Number(row.dias_para_vencer)
    const situacao = row.lote === 'SEM LOTE' ? 'sem_lote' : days == null ? 'sem_validade' : days < 0 ? 'vencido' : days <= Number(row.dias_alerta) ? 'vencendo' : 'ok'
    return { id: String(row.id), produto_id: String(row.produto_id), produto: String(row.produto), codigo: row.codigo ?? null, unidade: row.unidade_medida ?? null,
      local_estoque_id: String(row.local_estoque_id), local: row.local ?? null, lote: String(row.lote), validade: row.validade ?? null, fabricacao: row.fabricacao ?? null,
      quantidade: Number(row.quantidade), dias_para_vencer: days, situacao }
  })
  const sum = (status: string) => records.filter(row => row.situacao === status).length
  const filtered = filters.situacao === 'todos' ? records : records.filter(row => row.situacao === (filters.situacao === 'vencidos' ? 'vencido' : filters.situacao === 'vencendo' ? 'vencendo' : 'sem_lote'))
  return { records: filtered, resumo: { vencidos: sum('vencido'), vencendo: sum('vencendo'), sem_lote: sum('sem_lote'), total: records.length } }
}

/** Identifica (parte de) um lote: passa a quantidade para outro lote do mesmo produto e local. */
export async function reclassifyLot(company: number, actor: number, input: z.infer<typeof lotReclassifySchema>) {
  context(company, actor)
  const [row] = await runQuery<Row>(`SELECT erp.reclassificar_lote(e.empresa_id, $2, $3, $4::date, $5) AS id FROM (SELECT $1::bigint AS empresa_id) e`,
    [company, input.lote_id, input.lote_destino, input.validade ?? null, input.quantidade])
  return { lote_id: String(row.id) }
}

export async function updateLotValidity(company: number, actor: number, id: number, input: z.infer<typeof lotValiditySchema>) {
  context(company, actor)
  const [row] = await runQuery<Row>(`UPDATE erp.lotes_estoque SET validade = $3, fabricacao = coalesce($4, fabricacao), atualizado_em = now() WHERE empresa_id = $1 AND id = $2 AND lote <> 'SEM LOTE' RETURNING id`,
    [company, id, input.validade, input.fabricacao ?? null])
  if (!row) throw new ErpDomainError('NOT_FOUND', 'Lote não encontrado (o SEM LOTE não tem validade: identifique o lote antes).', 404)
  return { id: String(row.id) }
}

/** Histórico de um lote: de que movimento (compra, venda, transferência) veio ou saiu. */
export async function lotHistory(company: number, id: number) {
  context(company)
  const rows = await runQuery<Row>(`SELECT m.id, m.quantidade, m.motivo, m.criado_em, s.tipo, s.origem_tipo, s.origem_id, s.data_operacional::text
    FROM erp.lotes_movimentos m LEFT JOIN erp.movimentacoes_estoque s ON s.empresa_id = m.empresa_id AND s.id = m.movimentacao_id
    WHERE m.empresa_id = $1 AND m.lote_id = $2 ORDER BY m.id DESC LIMIT 200`, [company, id])
  return { records: rows.map(row => ({ id: String(row.id), quantidade: Number(row.quantidade), motivo: row.motivo ?? null, criado_em: row.criado_em, tipo: row.tipo ?? null,
    origem_tipo: row.origem_tipo ?? null, origem_id: row.origem_id == null ? null : String(row.origem_id), data: row.data_operacional ?? null })) }
}

// ------------------------------------------------------------------ números de série

export const serialFiltersSchema = z.object({
  produto_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['em_estoque', 'vendido', 'baixado', 'todos']).default('em_estoque'),
  q: z.string().trim().max(100).optional(),
}).strict()
export const serialRegisterSchema = z.object({
  produto_id: z.coerce.number().int().positive(),
  local_estoque_id: z.coerce.number().int().positive().nullable().optional(),
  numeros: z.array(z.string().trim().min(1).max(80)).min(1).max(1000),
  observacao: z.string().trim().max(300).optional(),
}).strict()
export const serialExitSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(500),
  acao: z.enum(['vender', 'baixar', 'voltar_estoque']),
  venda_id: z.coerce.number().int().positive().optional(),
  observacao: z.string().trim().max(300).optional(),
}).strict()

export async function listSerials(company: number, filters: z.infer<typeof serialFiltersSchema>) {
  context(company)
  const params: unknown[] = [company]
  const where = ['s.empresa_id = $1']
  if (filters.status !== 'todos') { params.push(filters.status); where.push(`s.status = $${params.length}`) }
  if (filters.produto_id) { params.push(filters.produto_id); where.push(`s.produto_id = $${params.length}`) }
  if (filters.q) { params.push(`%${filters.q}%`); where.push(`(s.numero ILIKE $${params.length} OR p.nome ILIKE $${params.length})`) }
  const [rows, products] = await Promise.all([
    runQuery<Row>(`SELECT s.*, p.nome AS produto, le.nome AS local, v.numero AS venda_numero, c.numero AS compra_numero
      FROM erp.numeros_serie s JOIN erp.produtos p ON p.empresa_id = s.empresa_id AND p.id = s.produto_id
      LEFT JOIN erp.locais_estoque le ON le.empresa_id = s.empresa_id AND le.id = s.local_estoque_id
      LEFT JOIN erp.vendas v ON v.empresa_id = s.empresa_id AND v.id = s.venda_id
      LEFT JOIN erp.compras c ON c.empresa_id = s.empresa_id AND c.id = s.compra_id
      WHERE ${where.join(' AND ')} ORDER BY s.id DESC LIMIT 1000`, params),
    // Produtos com série: unidades no estoque físico x números cadastrados em estoque.
    runQuery<Row>(`SELECT p.id, p.nome, coalesce((SELECT sum(quantidade_fisica) FROM erp.saldos_estoque se WHERE se.empresa_id = p.empresa_id AND se.produto_id = p.id), 0) AS saldo,
      (SELECT count(*) FROM erp.numeros_serie s WHERE s.empresa_id = p.empresa_id AND s.produto_id = p.id AND s.status = 'em_estoque') AS com_numero
      FROM erp.produtos p WHERE p.empresa_id = $1 AND p.controla_serie AND p.excluido_em IS NULL ORDER BY p.nome`, [company]),
  ])
  return {
    records: rows.map(row => ({ id: String(row.id), produto_id: String(row.produto_id), produto: String(row.produto), numero: String(row.numero), status: String(row.status),
      local: row.local ?? null, venda_id: row.venda_id == null ? null : String(row.venda_id), venda_numero: row.venda_numero ?? null, compra_numero: row.compra_numero ?? null,
      entrada_em: row.entrada_em, saida_em: row.saida_em ?? null, observacao: row.observacao ?? null })),
    produtos: products.map(row => ({ id: String(row.id), nome: String(row.nome), saldo: Number(row.saldo), com_numero: Number(row.com_numero), sem_numero: Math.max(Number(row.saldo) - Number(row.com_numero), 0) })),
  }
}

/** Cadastra os números das unidades que já estão no estoque (sem movimentar o saldo). */
export async function registerSerials(company: number, actor: number, input: z.infer<typeof serialRegisterSchema>) {
  context(company, actor)
  const numbers = [...new Set(input.numeros.map(item => item.trim()))]
  return withTransaction(async client => {
    const product = (await client.query(`SELECT p.id, p.controla_serie, coalesce((SELECT sum(quantidade_fisica) FROM erp.saldos_estoque se WHERE se.empresa_id = p.empresa_id AND se.produto_id = p.id), 0) AS saldo,
      (SELECT count(*) FROM erp.numeros_serie s WHERE s.empresa_id = p.empresa_id AND s.produto_id = p.id AND s.status = 'em_estoque') AS com_numero
      FROM erp.produtos p WHERE p.empresa_id = $1 AND p.id = $2 AND p.excluido_em IS NULL FOR UPDATE OF p`, [company, input.produto_id])).rows[0] as Row | undefined
    if (!product) throw new ErpDomainError('NOT_FOUND', 'Produto não encontrado.', 404)
    if (!product.controla_serie) throw new ErpDomainError('VALIDATION_ERROR', 'Ligue "controla número de série" no cadastro do produto antes.', 422)
    if (Number(product.com_numero) + numbers.length > Number(product.saldo) + 1e-6)
      throw new ErpDomainError('VALIDATION_ERROR', `O estoque tem ${Number(product.saldo)} unidade(s) e ${Number(product.com_numero)} já têm número. Para unidades novas, informe os números na entrada.`, 422)
    const existing = (await client.query(`SELECT numero FROM erp.numeros_serie WHERE empresa_id = $1 AND produto_id = $2 AND numero = ANY($3::text[]) AND status = 'em_estoque'`, [company, input.produto_id, numbers])).rows
    if (existing.length) throw new ErpDomainError('VALIDATION_ERROR', `Já estão no estoque: ${existing.map(row => row.numero).join(', ')}.`, 422)
    for (const numero of numbers) {
      await client.query(`INSERT INTO erp.numeros_serie(empresa_id, produto_id, numero, local_estoque_id, observacao, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $6, $6)
        ON CONFLICT (empresa_id, produto_id, numero) DO UPDATE SET status = 'em_estoque', saida_em = NULL, venda_id = NULL, saida_movimentacao_id = NULL,
          local_estoque_id = EXCLUDED.local_estoque_id, observacao = EXCLUDED.observacao, atualizado_por = EXCLUDED.atualizado_por`,
      [company, input.produto_id, numero, input.local_estoque_id ?? null, input.observacao || null, actor])
    }
    return { cadastrados: numbers.length }
  })
}

/** Liga números a uma venda (saída), dá baixa (perda, garantia) ou devolve ao estoque. */
export async function moveSerials(company: number, actor: number, input: z.infer<typeof serialExitSchema>) {
  context(company, actor)
  return withTransaction(async client => {
    if (input.acao === 'vender') {
      if (!input.venda_id) throw new ErpDomainError('VALIDATION_ERROR', 'Escolha a venda.', 422)
      const sale = (await client.query(`SELECT id FROM erp.vendas WHERE empresa_id = $1 AND id = $2 AND status = 'confirmada' AND excluido_em IS NULL`, [company, input.venda_id])).rows[0]
      if (!sale) throw new ErpDomainError('VALIDATION_ERROR', 'Venda confirmada não encontrada.', 422)
      // ES-29: o número só se liga a uma venda que leva aquele produto (direto ou como peça de kit), entregue ou não.
      const outside = (await client.query(`SELECT s.numero FROM erp.numeros_serie s WHERE s.empresa_id = $1 AND s.id = ANY($2::bigint[])
        AND NOT EXISTS (SELECT 1 FROM erp.vendas_itens i WHERE i.empresa_id = s.empresa_id AND i.venda_id = $3 AND i.produto_id = s.produto_id AND i.excluido_em IS NULL)
        AND NOT EXISTS (SELECT 1 FROM erp.reservas_estoque r JOIN erp.vendas_itens i ON i.empresa_id = r.empresa_id AND i.id = r.venda_item_id WHERE r.empresa_id = s.empresa_id AND i.venda_id = $3 AND r.produto_id = s.produto_id) LIMIT 1`,
      [company, input.ids, input.venda_id])).rows[0]
      if (outside) throw new ErpDomainError('VALIDATION_ERROR', `O produto do número de série ${outside.numero} não está nesta venda.`, 422)
    }
    const from = input.acao === 'voltar_estoque' ? ['vendido', 'baixado'] : ['em_estoque']
    const status = input.acao === 'vender' ? 'vendido' : input.acao === 'baixar' ? 'baixado' : 'em_estoque'
    const rows = (await client.query(`UPDATE erp.numeros_serie SET status = $4, venda_id = $5, saida_em = CASE WHEN $4 = 'em_estoque' THEN NULL ELSE now() END,
        saida_movimentacao_id = CASE WHEN $4 = 'em_estoque' THEN NULL ELSE saida_movimentacao_id END, observacao = coalesce($6, observacao), atualizado_por = $7
      WHERE empresa_id = $1 AND id = ANY($2::bigint[]) AND status = ANY($3::text[]) RETURNING id`,
    [company, input.ids, from, status, input.acao === 'vender' ? input.venda_id : null, input.observacao || null, actor])).rows
    if (rows.length !== input.ids.length) throw new ErpDomainError('INVALID_STATE', 'Algum número não está na situação esperada. Atualize a lista.', 409, undefined, 'refresh')
    if (input.acao === 'voltar_estoque') {
      // ES-29: cada número em estoque é uma unidade em estoque. Sem a unidade, a volta é pela devolução ou por uma entrada.
      const excess = (await client.query(`SELECT p.nome, coalesce((SELECT sum(se.quantidade_fisica) FROM erp.saldos_estoque se WHERE se.empresa_id = p.empresa_id AND se.produto_id = p.id), 0)::float AS saldo
        FROM erp.produtos p WHERE p.empresa_id = $1 AND p.id IN (SELECT produto_id FROM erp.numeros_serie WHERE empresa_id = $1 AND id = ANY($2::bigint[]))
          AND (SELECT count(*) FROM erp.numeros_serie s WHERE s.empresa_id = p.empresa_id AND s.produto_id = p.id AND s.status = 'em_estoque')
            > coalesce((SELECT sum(se.quantidade_fisica) FROM erp.saldos_estoque se WHERE se.empresa_id = p.empresa_id AND se.produto_id = p.id), 0) LIMIT 1`, [company, input.ids])).rows[0]
      if (excess) throw new ErpDomainError('VALIDATION_ERROR', `${excess.nome} tem ${excess.saldo} unidade(s) em estoque, todas com número. Para a unidade voltar, registre a devolução da venda ou uma entrada.`, 422)
    }
    return { alterados: rows.length }
  })
}
