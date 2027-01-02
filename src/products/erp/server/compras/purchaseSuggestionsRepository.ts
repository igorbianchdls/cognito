// Sugestão de compra: produtos com estoque disponível + pedidos em aberto no ponto de reposição (ou abaixo do
// mínimo), agrupados pelo fornecedor da última compra. Um clique gera os pedidos em rascunho para revisar.
import { z } from 'zod'
import { runQuery, withTransaction } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'
import { createPurchaseRecord } from './purchasesRepository'

type Row = Record<string, unknown>
function context(company: number, actor?: number) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company || (actor !== undefined && (ctx.userId !== actor || ctx.readOnly))) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
}
const num = (value: unknown) => Number(value ?? 0)

export const purchaseSuggestionOrderSchema = z.object({
  chave_operacao: z.string().uuid(),
  grupos: z.array(z.object({
    fornecedor_id: z.coerce.number().int().positive(),
    itens: z.array(z.object({
      produto_id: z.coerce.number().int().positive(),
      quantidade: z.number().positive().max(1e9),
      valor_unitario: z.number().min(0).max(1e10),
    }).strict()).min(1).max(200),
  }).strict()).min(1).max(30),
}).strict()

/** Produtos para repor, com consumo dos últimos 90 dias, cobertura e o fornecedor sugerido. */
export async function listPurchaseSuggestions(company: number) {
  context(company)
  const rows = await runQuery<Row>(`
    WITH saldo AS (
      SELECT produto_id, sum(quantidade_fisica - quantidade_reservada - erp.quantidade_vencida(empresa_id, produto_id, local_estoque_id)) AS disponivel FROM erp.saldos_estoque WHERE empresa_id = $1 GROUP BY produto_id
    ), aberto AS (
      SELECT i.produto_id, sum(greatest(i.quantidade - coalesce(i.quantidade_recebida, 0), 0)) AS em_compra
      FROM erp.compras_itens i JOIN erp.compras c ON c.empresa_id = i.empresa_id AND c.id = i.compra_id
      WHERE i.empresa_id = $1 AND i.excluido_em IS NULL AND c.excluido_em IS NULL AND i.produto_id IS NOT NULL
        AND c.status IN ('rascunho', 'confirmada', 'parcialmente_recebida')
      GROUP BY i.produto_id
    ), consumo AS (
      SELECT produto_id, -sum(quantidade) AS saidas FROM erp.movimentacoes_estoque
      WHERE empresa_id = $1 AND tipo = 'saida' AND coalesce(data_operacional, ocorrido_em::date) >= erp.hoje() - 90 GROUP BY produto_id
    ), fornecedor AS (
      -- CP-60: a última compra confirmada do produto; sem compra, o vínculo do cadastro. Preço já com o desconto do item, sem frete.
      SELECT DISTINCT ON (o.produto_id) o.produto_id, o.fornecedor_id, o.ultimo_custo, o.ultima_compra_em, e.nome AS fornecedor_nome
      FROM (
        SELECT i.produto_id, c.fornecedor_id, round(i.total / i.quantidade, 4) AS ultimo_custo, c.data_compra AS ultima_compra_em, 1 AS prioridade, i.id
        FROM erp.compras_itens i JOIN erp.compras c ON c.empresa_id = i.empresa_id AND c.id = i.compra_id
        WHERE i.empresa_id = $1 AND i.produto_id IS NOT NULL AND i.excluido_em IS NULL AND c.excluido_em IS NULL
          AND c.tipo_movimento = 'compra' AND c.status IN ('confirmada', 'parcialmente_recebida', 'recebida')
        UNION ALL
        SELECT produto_id, fornecedor_id, ultimo_custo, ultima_compra_em, 2, id FROM erp.fornecedores_produtos WHERE empresa_id = $1 AND excluido_em IS NULL AND ativo
      ) o JOIN erp.entidades e ON e.empresa_id = $1 AND e.id = o.fornecedor_id AND e.excluido_em IS NULL AND e.ativo
      ORDER BY o.produto_id, o.ultima_compra_em DESC NULLS LAST, o.prioridade, o.id DESC
    )
    SELECT p.id, p.nome, p.codigo, p.unidade_medida, p.custo, p.estoque_minimo, p.estoque_maximo, p.ponto_reposicao,
      coalesce(s.disponivel, 0) AS disponivel, coalesce(a.em_compra, 0) AS em_compra, coalesce(co.saidas, 0) AS consumo_90d,
      f.fornecedor_id, f.fornecedor_nome, f.ultimo_custo, f.ultima_compra_em::text AS ultima_compra_em
    FROM erp.produtos p
    LEFT JOIN saldo s ON s.produto_id = p.id
    LEFT JOIN aberto a ON a.produto_id = p.id
    LEFT JOIN consumo co ON co.produto_id = p.id
    LEFT JOIN fornecedor f ON f.produto_id = p.id
    WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND p.ativo AND p.controla_estoque
      AND coalesce(nullif(p.ponto_reposicao, 0), p.estoque_minimo, 0) > 0
      AND coalesce(s.disponivel, 0) + coalesce(a.em_compra, 0) <= coalesce(nullif(p.ponto_reposicao, 0), p.estoque_minimo)
    ORDER BY f.fornecedor_nome NULLS LAST, p.nome
    LIMIT 500`, [company])
  const items = rows.map(row => {
    const disponivel = num(row.disponivel), emCompra = num(row.em_compra), consumo = num(row.consumo_90d)
    const gatilho = num(row.ponto_reposicao) > 0 ? num(row.ponto_reposicao) : num(row.estoque_minimo)
    const alvo = num(row.estoque_maximo) > gatilho ? num(row.estoque_maximo) : Math.max(gatilho * 2, num(row.estoque_minimo))
    const diario = consumo / 90
    return {
      produto_id: String(row.id), nome: String(row.nome), codigo: row.codigo == null ? null : String(row.codigo), unidade: row.unidade_medida == null ? null : String(row.unidade_medida),
      disponivel, em_compra: emCompra, estoque_minimo: num(row.estoque_minimo), ponto_reposicao: num(row.ponto_reposicao), estoque_maximo: row.estoque_maximo == null ? null : num(row.estoque_maximo),
      consumo_90d: consumo, cobertura_dias: diario > 0 ? Math.floor(Math.max(disponivel, 0) / diario) : null,
      quantidade_sugerida: Math.max(Math.ceil(alvo - disponivel - emCompra), 1),
      custo_unitario: row.ultimo_custo != null ? num(row.ultimo_custo) : num(row.custo),
      fornecedor_id: row.fornecedor_id == null ? null : String(row.fornecedor_id), fornecedor_nome: row.fornecedor_nome == null ? null : String(row.fornecedor_nome), ultima_compra_em: row.ultima_compra_em == null ? null : String(row.ultima_compra_em).slice(0, 10),
    }
  })
  const groups = new Map<string, { fornecedor_id: string | null; fornecedor_nome: string; itens: typeof items; total: number }>()
  for (const item of items) {
    const key = item.fornecedor_id ?? 'sem'
    const group = groups.get(key) ?? { fornecedor_id: item.fornecedor_id, fornecedor_nome: item.fornecedor_nome ?? 'Sem fornecedor cadastrado', itens: [], total: 0 }
    group.itens.push(item); group.total = Math.round((group.total + item.quantidade_sugerida * item.custo_unitario) * 100) / 100
    groups.set(key, group)
  }
  return { grupos: [...groups.values()], total_itens: items.length }
}

/** Gera um pedido de compra em rascunho por fornecedor. Repetir a mesma chave não duplica. */
export async function createPurchasesFromSuggestions(company: number, actor: number, input: z.infer<typeof purchaseSuggestionOrderSchema>) {
  context(company, actor)
  return withTransaction(async client => {
    const created: { fornecedor_id: string; compra_id: string; numero: string | null }[] = []
    for (const group of input.grupos) {
      const record = await createPurchaseRecord(client, {
        tenantId: company, actorId: actor, entityId: 'pedidos-compra', idempotencyKey: `sugestao:${input.chave_operacao}:${group.fornecedor_id}`,
        values: { fornecedor_id: group.fornecedor_id, tipo_movimento: 'cotacao', tipo_compra: 'produto', gera_financeiro: true, observacoes: 'Gerado pela sugestão de compra (estoque mínimo).',
          itens: group.itens.map(item => ({ produto_id: item.produto_id, quantidade: item.quantidade, valor_unitario: item.valor_unitario })) },
      })
      const numero = (await client.query('SELECT numero FROM erp.compras WHERE empresa_id = $1 AND id = $2', [company, Number(record.id)])).rows[0]?.numero
      created.push({ fornecedor_id: String(group.fornecedor_id), compra_id: String(record.id), numero: numero == null ? null : String(numero) })
    }
    return { compras: created }
  })
}
