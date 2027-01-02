// Extrato de movimentações: as parcelas a receber (receitas) e a pagar (despesas) do período numa lista só, com o saldo
// acumulado linha a linha e os cartões Receitas em aberto, Receitas realizadas, Despesas em aberto, Despesas realizadas
// e Total do período. Pago e saldo usam a mesma composição das telas de contas (pagamentos, créditos e renegociações).
import { runQuery } from '@/lib/postgres'
import { ERP_TODAY_SQL } from '../core/businessDate'
import { financialCompositionSql } from './financialComposition'
import { takeKpis } from './financeKpis'
import { listKpiAggregates, listKpiClause } from '../core/listKpis'
import { dateText } from '../core/repositoryCore'

function sideSql(side: 'receber' | 'pagar') {
  const receiving = side === 'receber'
  return `SELECT '${receiving ? 'receita' : 'despesa'}'::text AS natureza, '${side}'::text AS lado,
      parcelas.id::text AS parcela_id, contas.id::text AS conta_id, parcelas.numero_parcela, parcelas.data_vencimento AS data,
      contas.descricao, COALESCE(categorias.nome, '') AS categoria, entidades.nome AS entidade,
      parcelas.conta_financeira_id::text AS conta_financeira_id, COALESCE(financeiras.nome, '') AS conta_financeira,
      -- Parcela renegociada: o que foi recebido ou pago antes do acordo continua; o resto está nas parcelas novas.
      CASE WHEN composicao.transferido > 0 THEN composicao.dinheiro + composicao.credito ELSE composicao.valor END AS valor,
      composicao.dinheiro AS realizado, composicao.saldo,
      CASE
        WHEN contas.status = 'cancelado' OR parcelas.status = 'cancelado' THEN 'cancelado'
        WHEN composicao.transferido > 0 AND composicao.dinheiro + composicao.credito = 0 THEN 'renegociado'
        WHEN composicao.saldo = 0 THEN 'pago'
        WHEN parcelas.data_vencimento < ${ERP_TODAY_SQL} THEN 'vencido'
        WHEN composicao.dinheiro + composicao.credito > 0 THEN 'parcial'
        ELSE 'aberto'
      END AS status,
      concat_ws(' ', contas.descricao, contas.numero_documento, entidades.nome, categorias.nome) AS searchable
    FROM erp.contas_${side} AS contas
    JOIN erp.entidades AS entidades ON entidades.empresa_id = contas.empresa_id AND entidades.id = contas.${receiving ? 'cliente_id' : 'fornecedor_id'}
    JOIN erp.contas_${side}_parcelas AS parcelas ON parcelas.empresa_id = contas.empresa_id AND parcelas.conta_${side}_id = contas.id AND parcelas.excluido_em IS NULL
    ${financialCompositionSql(side)}
    LEFT JOIN erp.categorias AS categorias ON categorias.empresa_id = contas.empresa_id AND categorias.id = contas.categoria_id
    LEFT JOIN erp.contas_financeiras AS financeiras ON financeiras.empresa_id = parcelas.empresa_id AND financeiras.id = parcelas.conta_financeira_id
    WHERE contas.empresa_id = $1 AND contas.excluido_em IS NULL AND contas.tipo_lancamento = 'efetivo'`
}

export async function listStatement(tenantId: number, input: { query?: string; filters?: Record<string, string>; page?: number; pageSize?: number }) {
  const params: unknown[] = [tenantId]
  const f = input.filters ?? {}
  const page = Math.max(1, Math.floor(Number(input.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(input.pageSize) || 50)))
  const start = dateText(f.data_inicio), end = dateText(f.data_fim)
  const accounts = String(f.conta_financeira_id ?? '').split(',').filter(id => /^\d+$/.test(id))
  const kinds = String(f.tipo ?? '').split(',').filter(kind => kind === 'receita' || kind === 'despesa')
  const query = String(input.query ?? '').trim()
  // Cancelados e renegociados sem nada recebido não entram no extrato (não são movimento a receber/pagar).
  const above = [
    ` AND status NOT IN ('cancelado', 'renegociado')`,
    start ? ` AND data >= $${params.push(start)}` : '',
    end ? ` AND data <= $${params.push(end)}` : '',
    accounts.length ? ` AND conta_financeira_id = ANY($${params.push(accounts)}::text[])` : '',
    kinds.length === 1 ? ` AND natureza = $${params.push(kinds[0])}` : '',
    query ? ` AND searchable ILIKE $${params.push(`%${query}%`)}` : '',
  ].join('')
  const rowFilter = listKpiClause('extrato', f.kpi)
  const rows = await runQuery<Record<string, unknown>>(
    `WITH rows AS (${sideSql('receber')} UNION ALL ${sideSql('pagar')}),
     base AS (SELECT * FROM rows WHERE true${above}),
     kpis AS (SELECT ${listKpiAggregates('extrato')} FROM base),
     filtrado AS (
       SELECT *, CASE WHEN natureza = 'receita' THEN valor ELSE -valor END AS valor_assinado FROM base WHERE true${rowFilter}
     ),
     comSaldo AS (
       SELECT *, sum(valor_assinado) OVER (ORDER BY data, natureza DESC, parcela_id) AS saldo_acumulado, count(*) OVER ()::int AS __total FROM filtrado
     ),
     pagina AS (SELECT * FROM comSaldo ORDER BY data, natureza DESC, parcela_id LIMIT $${params.push(pageSize)} OFFSET $${params.push((page - 1) * pageSize)})
     SELECT pagina.*, kpis.* FROM kpis LEFT JOIN pagina ON true ORDER BY data, natureza DESC, parcela_id`,
    params,
  )
  const kpis = takeKpis({ ...(rows[0] ?? {}) })
  const real = rows.filter(row => row.parcela_id != null)
  return {
    records: real.map(row => ({
      id: `${row.lado}:${row.parcela_id}`, lado: String(row.lado), natureza: String(row.natureza), conta_id: String(row.conta_id), parcela_id: String(row.parcela_id),
      parcela: Number(row.numero_parcela ?? 1), data: dateText(row.data) || '', descricao: String(row.descricao ?? ''), categoria: String(row.categoria ?? ''),
      entidade: String(row.entidade ?? ''), conta_financeira: String(row.conta_financeira ?? ''), status: String(row.status ?? ''),
      valor: Number(row.valor_assinado ?? 0), realizado: Number(row.realizado ?? 0), saldo_aberto: Number(row.saldo ?? 0), saldo: Number(row.saldo_acumulado ?? 0),
    })),
    total: Number(real[0]?.__total ?? 0), page, pageSize, kpis,
  }
}
