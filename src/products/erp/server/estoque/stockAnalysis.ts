// Curva ABC (por faturamento das vendas confirmadas), giro e cobertura em dias (pelas saídas de estoque) no período.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'

type Row = Record<string, unknown>
export const stockAnalysisSchema = z.object({ dias: z.coerce.number().int().refine(value => [30, 60, 90, 180, 365].includes(value), 'Período inválido.').default(90) }).strict()

/** Classe ABC pelo acumulado: até 80% do faturamento é A, até 95% é B, o resto (e quem não vendeu) é C. */
export function abcClass(accumulatedShareBefore: number) {
  return accumulatedShareBefore < 0.8 ? 'A' : accumulatedShareBefore < 0.95 ? 'B' : 'C'
}

export async function stockAnalysis(company: number, input: z.infer<typeof stockAnalysisSchema>) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  const rows = await runQuery<Row>(`
    WITH receita AS (
      SELECT i.produto_id, sum(i.total) AS faturamento, sum(i.quantidade) AS vendido, sum(i.quantidade * coalesce(i.custo_unitario, 0)) AS custo_vendido
      FROM erp.vendas_itens i JOIN erp.vendas v ON v.empresa_id = i.empresa_id AND v.id = i.venda_id
      WHERE i.empresa_id = $1 AND i.produto_id IS NOT NULL AND i.excluido_em IS NULL AND v.excluido_em IS NULL AND v.status = 'confirmada'
        AND v.data_venda >= erp.hoje() - $2::int
      GROUP BY i.produto_id
    ), movimento AS (
      SELECT produto_id, -sum(quantidade) FILTER (WHERE tipo = 'saida') AS saidas, sum(quantidade) AS liquido
      FROM erp.movimentacoes_estoque WHERE empresa_id = $1 AND coalesce(data_operacional, ocorrido_em::date) >= erp.hoje() - $2::int GROUP BY produto_id
    ), saldo AS (
      SELECT produto_id, sum(quantidade_fisica) AS quantidade, sum(quantidade_fisica * custo_medio) AS valor FROM erp.saldos_estoque WHERE empresa_id = $1 GROUP BY produto_id
    )
    SELECT p.id, p.nome, p.codigo, p.unidade_medida, coalesce(r.faturamento, 0) AS faturamento, coalesce(r.vendido, 0) AS vendido, coalesce(r.custo_vendido, 0) AS custo_vendido,
      coalesce(m.saidas, 0) AS saidas, coalesce(m.liquido, 0) AS liquido, coalesce(s.quantidade, 0) AS saldo, coalesce(s.valor, 0) AS valor_estoque
    FROM erp.produtos p
    LEFT JOIN receita r ON r.produto_id = p.id
    LEFT JOIN movimento m ON m.produto_id = p.id
    LEFT JOIN saldo s ON s.produto_id = p.id
    WHERE p.empresa_id = $1 AND p.excluido_em IS NULL AND (p.controla_estoque OR r.faturamento IS NOT NULL)
    ORDER BY coalesce(r.faturamento, 0) DESC, p.nome LIMIT 2000`, [company, input.dias])
  const total = rows.reduce((sum, row) => sum + Number(row.faturamento), 0)
  let accumulated = 0
  const records = rows.map(row => {
    const revenue = Number(row.faturamento), balance = Number(row.saldo), outflow = Number(row.saidas)
    const classe = revenue > 0 && total > 0 ? abcClass(accumulated / total) : 'C'
    accumulated += revenue
    // Giro no período: saídas / estoque médio (saldo inicial estimado pelo líquido dos movimentos).
    const initial = balance - Number(row.liquido)
    const average = (Math.max(balance, 0) + Math.max(initial, 0)) / 2
    return {
      produto_id: String(row.id), nome: String(row.nome), codigo: row.codigo ?? null, unidade: row.unidade_medida ?? null, classe,
      faturamento: revenue, participacao: total > 0 ? Math.round(revenue / total * 10000) / 100 : 0, acumulado: total > 0 ? Math.round(accumulated / total * 10000) / 100 : 0,
      vendido: Number(row.vendido), margem: revenue > 0 ? Math.round((revenue - Number(row.custo_vendido)) / revenue * 10000) / 100 : null,
      saidas: outflow, saldo: balance, valor_estoque: Math.round(Number(row.valor_estoque) * 100) / 100,
      giro: average > 0 ? Math.round(outflow / average * 100) / 100 : null,
      cobertura_dias: outflow > 0 ? Math.floor(Math.max(balance, 0) / (outflow / input.dias)) : null,
      parado: balance > 0 && outflow === 0,
    }
  })
  const summary = (classe: string) => { const list = records.filter(row => row.classe === classe); return { produtos: list.length, faturamento: Math.round(list.reduce((sum, row) => sum + row.faturamento, 0) * 100) / 100, valor_estoque: Math.round(list.reduce((sum, row) => sum + row.valor_estoque, 0) * 100) / 100 } }
  return { dias: input.dias, records, resumo: { A: summary('A'), B: summary('B'), C: summary('C'), parados: records.filter(row => row.parado).length,
    valor_parado: Math.round(records.filter(row => row.parado).reduce((sum, row) => sum + row.valor_estoque, 0) * 100) / 100 } }
}
