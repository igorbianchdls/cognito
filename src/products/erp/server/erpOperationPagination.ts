import { runQuery } from '@/lib/postgres'
import type { ErpOperationListInput, ErpOperationPage } from './erpManagementRepository'
import { takeKpis } from './financeiro/financeKpis'
import { listKpiAggregates, listKpiClause } from './erpListKpis'
import type { ListKpiKind } from '@/products/erp/shared/listKpis'

/**
 * Lista com cartões: `above` monta os filtros de cima (valem para a tabela e para os cartões) e devolve o SQL sobre as
 * colunas da lista, empurrando os valores com `push`; `rowFilter` faz o mesmo para os filtros só da tabela (situação).
 * O cartão escolhido vem em `input.filters.kpi`.
 */
export type OperationFilterOptions = {
  /** Sem `kind`, a lista só aceita os filtros, sem cartões. */
  kind?: ListKpiKind
  above?: (filters: Record<string, string>, push: (value: unknown) => string) => string
  rowFilter?: (filters: Record<string, string>, push: (value: unknown) => string) => string
}

export type OperationKpiOptions = OperationFilterOptions

export async function readOperationPage(tenantId: number, selectSql: string, orderBy: string, input: ErpOperationListInput, options?: OperationFilterOptions): Promise<ErpOperationPage> {
  const page = Math.max(1, Math.floor(Number(input.page) || 1))
  const pageSize = input.exportLimit ? Math.min(10_000, Math.max(1, Math.floor(input.exportLimit))) : Math.min(100, Math.max(10, Math.floor(Number(input.pageSize) || 50)))
  const offset = input.exportLimit ? 0 : (page - 1) * pageSize
  const params: unknown[] = [tenantId, input.query?.trim() || '', pageSize, offset]
  const push = (value: unknown) => `$${params.push(value)}`
  const filters = input.filters ?? {}
  const above = options?.above?.(filters, push) ?? ''
  const rowFilter = (options?.rowFilter?.(filters, push) ?? '') + (options?.kind ? listKpiClause(options.kind, filters.kpi) : '')
  // The aggregate returns one row, even beyond the last page. Both values share a snapshot.
  const rows = await runQuery<{ total: number; records: Record<string, unknown>[]; kpis?: Record<string, unknown> | null }>(
    `WITH operation_records AS (${selectSql}), base AS (
       SELECT * FROM operation_records WHERE ($2='' OR to_jsonb(operation_records)::text ILIKE '%' || $2 || '%')${above}
     ), filtered AS (
       SELECT * FROM base WHERE true${rowFilter}
     ), page_records AS (SELECT * FROM filtered ORDER BY ${orderBy} LIMIT $3 OFFSET $4)
     SELECT (SELECT count(*)::int FROM filtered) AS total,
       COALESCE((SELECT jsonb_agg(to_jsonb(page_records)) FROM page_records),'[]'::jsonb) AS records${options?.kind ? `,
       (SELECT to_jsonb(k) FROM (SELECT ${listKpiAggregates(options.kind)} FROM base) AS k) AS kpis` : ''}`,
    params,
  )
  const kpis = rows[0].kpis ? takeKpis({ ...rows[0].kpis }) : null
  return { records: rows[0].records, total: Number(rows[0].total), page, pageSize, ...(kpis ? { kpis } : {}) }
}
