// Centros de custo: lista com cartões (Ativos, Inativos, Todos), criar, editar e ativar/inativar.
// A tabela não tem versão nem histórico de cadastros; a edição grava direto (último que salva vale).
import { runQuery } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'
import { takeKpis } from '../financeiro/financeKpis'
import { listKpiClause, listWithKpisSql } from '../core/listKpis'

export async function listCostCenters(tenantId: number, input: { query?: string; status?: string; kpi?: string; page?: number; pageSize?: number }) {
  const params: unknown[] = [tenantId]
  const page = Math.max(1, Math.floor(Number(input.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(input.pageSize) || 50)))
  const query = String(input.query ?? '').trim()
  const above = query ? ` AND concat_ws(' ', nome, codigo) ILIKE $${params.push(`%${query}%`)}` : ''
  const status = input.status === 'ativo' ? ' AND ativo' : input.status === 'inativo' ? ' AND NOT ativo' : ''
  const rows = await runQuery<Record<string, unknown>>(listWithKpisSql({
    kind: 'itens',
    rowsSql: `SELECT id::text, codigo, nome, ativo FROM erp.centros_custo WHERE empresa_id = $1 AND excluido_em IS NULL`,
    columns: 'id, codigo, nome, ativo',
    above,
    rowFilter: status + listKpiClause('itens', input.kpi),
    order: 'nome ASC, id ASC',
    pagination: ` LIMIT $${params.push(pageSize)} OFFSET $${params.push((page - 1) * pageSize)}`,
  }), params)
  const kpis = takeKpis({ ...(rows[0] ?? {}) })
  const real = rows.filter(row => row.id != null)
  const records = real.map(row => ({ id: String(row.id), codigo: String(row.codigo ?? ''), nome: String(row.nome ?? ''), status: row.ativo ? 'ativo' : 'inativo' }))
  return { records, total: Number(real[0]?.__total ?? 0), page, pageSize, kpis }
}

function values(input: Record<string, unknown>) {
  const nome = String(input.nome ?? '').trim()
  if (!nome) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o nome do centro de custo.', 422)
  return { nome: nome.slice(0, 200), codigo: String(input.codigo ?? '').trim().slice(0, 60) || null, ativo: input.status !== 'inativo' }
}

export async function createCostCenter(tenantId: number, actorId: number, input: Record<string, unknown>) {
  const v = values(input)
  const rows = await runQuery<{ id: string }>(
    `INSERT INTO erp.centros_custo (empresa_id, nome, codigo, ativo, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id::text`,
    [tenantId, v.nome, v.codigo, v.ativo, actorId])
  return { id: rows[0].id }
}

export async function updateCostCenter(tenantId: number, actorId: number, id: number, input: Record<string, unknown>) {
  const v = values(input)
  const rows = await runQuery<{ id: string }>(
    `UPDATE erp.centros_custo SET nome = $3, codigo = $4, ativo = $5, atualizado_por = $6, atualizado_em = now()
     WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id::text`,
    [tenantId, id, v.nome, v.codigo, v.ativo, actorId])
  if (!rows[0]) throw new ErpDomainError('NOT_FOUND', 'Centro de custo não encontrado.', 404)
  return { id: rows[0].id }
}
