// Painel do vendedor: no mês, meta, vendido (vendas confirmadas), comissão prevista e paga, vendas em andamento
// e orçamentos abertos; e o ranking da equipe. O vendedor do usuário é o cadastro de vendedor com o mesmo e-mail.
import { z } from 'zod'
import { runQuery } from '@/lib/postgres'
import { getErpDatabaseContext } from '@/lib/erpDatabaseContext'
import { ErpDomainError } from '../../shared/erpErrors'

type Row = Record<string, unknown>
const round = (value: number) => Math.round(value * 100) / 100
// CO-31: a meta desconta a devolução, no mês da venda.
const returnedValue = (saleId: string) => `coalesce((SELECT sum(d.valor_total) FROM erp.devolucoes d WHERE d.empresa_id = $1 AND d.venda_id = ${saleId}), 0)`
export const sellerDashboardSchema = z.object({
  mes: z.string().regex(/^\d{4}-\d{2}$/, 'Mês inválido.').optional(),
  vendedor_id: z.coerce.number().int().positive().optional(),
}).strict()

/** Projeção linear do mês: o vendido até hoje dividido pelos dias corridos, vezes os dias do mês. */
export function monthForecast(sold: number, month: string, today: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  if (today.slice(0, 7) > month) return round(sold)
  if (today.slice(0, 7) < month) return 0
  const elapsed = Math.max(1, Number(today.slice(8, 10)))
  return round(sold / elapsed * days)
}

export async function sellerDashboard(company: number, input: z.infer<typeof sellerDashboardSchema>) {
  const ctx = getErpDatabaseContext()
  if (!ctx || ctx.tenantId !== company) throw new ErpDomainError('FORBIDDEN', 'Contexto autenticado inválido.', 403)
  const [{ hoje }] = await runQuery<{ hoje: string }>('SELECT erp.hoje()::text AS hoje FROM (SELECT $1::bigint AS empresa_id) e', [company])
  const month = input.mes ?? hoje.slice(0, 7)
  const start = `${month}-01`
  const sellers = await runQuery<Row>(`SELECT e.id::text, e.nome FROM erp.entidades e
    WHERE e.empresa_id = $1 AND e.eh_vendedor AND e.excluido_em IS NULL AND e.ativo ORDER BY e.nome LIMIT 500`, [company])
  const [me] = await runQuery<Row>('SELECT erp.vendedor_do_usuario(e.empresa_id)::text AS id FROM (SELECT $1::bigint AS empresa_id) e', [company])
  const mine = me?.id ? sellers.find(seller => String(seller.id) === String(me.id)) : undefined
  const sellerId = input.vendedor_id ? String(input.vendedor_id) : mine ? String(mine.id) : null
  const ranking = await runQuery<Row>(`WITH vendido AS (
      SELECT v.vendedor_id, sum(v.total - ${returnedValue('v.id')}) AS total, count(*) AS vendas FROM erp.vendas v
      WHERE v.empresa_id = $1 AND v.excluido_em IS NULL AND v.tipo_documento = 'venda' AND v.status = 'confirmada' AND v.vendedor_id IS NOT NULL
        AND v.data_venda >= $2::date AND v.data_venda < ($2::date + interval '1 month') GROUP BY 1),
    comissao AS (SELECT c.vendedor_id, sum(c.valor) AS prevista, sum(c.valor_pago) AS paga FROM erp.comissoes_lancamentos c
      WHERE c.empresa_id = $1 AND c.status = 'ativa' AND c.competencia >= $2::date AND c.competencia < ($2::date + interval '1 month') GROUP BY 1),
    meta AS (SELECT m.vendedor_id, m.valor FROM erp.metas_vendas m WHERE m.empresa_id = $1 AND m.mes = $2::date)
    SELECT e.id::text AS vendedor_id, e.nome, coalesce(vd.total, 0) AS vendido, coalesce(vd.vendas, 0) AS vendas, mt.valor AS meta,
      coalesce(cm.prevista, 0) AS comissao_prevista, coalesce(cm.paga, 0) AS comissao_paga
    FROM erp.entidades e LEFT JOIN vendido vd ON vd.vendedor_id = e.id LEFT JOIN comissao cm ON cm.vendedor_id = e.id LEFT JOIN meta mt ON mt.vendedor_id = e.id
    WHERE e.empresa_id = $1 AND e.eh_vendedor AND e.excluido_em IS NULL AND (vd.total IS NOT NULL OR mt.valor IS NOT NULL OR cm.prevista IS NOT NULL OR e.ativo)
    ORDER BY coalesce(vd.total, 0) DESC, e.nome LIMIT 200`, [company, start])
  const team = ranking.map((row, index) => {
    const sold = Number(row.vendido), goal = row.meta == null ? null : Number(row.meta)
    return { posicao: index + 1, vendedor_id: String(row.vendedor_id), nome: String(row.nome), vendido: round(sold), vendas: Number(row.vendas), meta: goal,
      atingido_pct: goal ? round(sold / goal * 100) : null, comissao_prevista: round(Number(row.comissao_prevista)), comissao_paga: round(Number(row.comissao_paga)) }
  })
  if (!sellerId) return { mes: month, hoje, vendedores: sellers.map(seller => ({ id: String(seller.id), nome: String(seller.nome) })), vendedor_id: null, eu: null, painel: null, equipe: team }
  const [pipeline] = await runQuery<Row>(`SELECT count(*) FILTER (WHERE tipo_documento = 'venda' AND status = 'rascunho') AS vendas_andamento,
      coalesce(sum(total) FILTER (WHERE tipo_documento = 'venda' AND status = 'rascunho'), 0) AS valor_andamento,
      count(*) FILTER (WHERE tipo_documento = 'orcamento' AND status = 'rascunho' AND (validade_em IS NULL OR validade_em >= erp.hoje())) AS orcamentos_abertos,
      coalesce(sum(total) FILTER (WHERE tipo_documento = 'orcamento' AND status = 'rascunho' AND (validade_em IS NULL OR validade_em >= erp.hoje())), 0) AS valor_orcamentos
    FROM erp.vendas WHERE empresa_id = $1 AND vendedor_id = $2 AND excluido_em IS NULL`, [company, sellerId])
  const daily = await runQuery<Row>(`SELECT data_venda::text AS data, sum(total - ${returnedValue('vendas.id')}) AS total, count(*) AS vendas FROM erp.vendas
    WHERE empresa_id = $1 AND vendedor_id = $2 AND excluido_em IS NULL AND tipo_documento = 'venda' AND status = 'confirmada'
      AND data_venda >= $3::date AND data_venda < ($3::date + interval '1 month') GROUP BY 1 ORDER BY 1`, [company, sellerId, start])
  const recent = await runQuery<Row>(`SELECT v.id::text, v.numero, v.data_venda::text AS data_venda, v.total, v.status, v.tipo_documento, coalesce(c.nome, v.cliente_snapshot->>'nome') AS cliente
    FROM erp.vendas v LEFT JOIN erp.entidades c ON c.empresa_id = v.empresa_id AND c.id = v.cliente_id
    WHERE v.empresa_id = $1 AND v.vendedor_id = $2 AND v.excluido_em IS NULL AND v.status <> 'cancelada' ORDER BY v.data_venda DESC, v.id DESC LIMIT 10`, [company, sellerId])
  const row = team.find(item => item.vendedor_id === sellerId) ?? { posicao: null, vendedor_id: sellerId, nome: String(sellers.find(seller => String(seller.id) === sellerId)?.nome ?? ''), vendido: 0, vendas: 0, meta: null, atingido_pct: null, comissao_prevista: 0, comissao_paga: 0 }
  const forecast = monthForecast(row.vendido, month, hoje)
  return {
    mes: month, hoje, vendedores: sellers.map(seller => ({ id: String(seller.id), nome: String(seller.nome) })), vendedor_id: sellerId, eu: mine ? String(mine.id) : null,
    painel: { ...row, ticket_medio: row.vendas ? round(row.vendido / row.vendas) : 0, projecao_mes: forecast, falta_meta: row.meta ? round(Math.max(row.meta - row.vendido, 0)) : null,
      comissao_media_pct: row.vendido ? round(row.comissao_prevista / row.vendido * 100) : null,
      vendas_andamento: Number(pipeline?.vendas_andamento ?? 0), valor_andamento: round(Number(pipeline?.valor_andamento ?? 0)),
      orcamentos_abertos: Number(pipeline?.orcamentos_abertos ?? 0), valor_orcamentos: round(Number(pipeline?.valor_orcamentos ?? 0)),
      por_dia: daily.map(day => ({ data: String(day.data), total: round(Number(day.total)), vendas: Number(day.vendas) })),
      recentes: recent.map(item => ({ ...item, total: Number(item.total) })) },
    equipe: team,
  }
}
