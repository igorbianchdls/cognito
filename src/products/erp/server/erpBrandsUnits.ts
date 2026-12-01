// Marcas e unidades de medida: listas simples (sem cartões, como no padrão de mercado), criar e editar.
// O produto guarda a abreviação da unidade (texto) e o id da marca.
import { runQuery, type SQLClient } from '@/lib/postgres'
import { ErpDomainError } from '@/products/erp/shared/erpErrors'

type ListInput = { query?: string; status?: string; page?: number; pageSize?: number }
type Query = Pick<SQLClient, 'query'>

// A lista inicial de unidades (UN, KG, CX...) é gravada pelo banco ao criar a empresa (erp.semear_unidades_medida).

function paging(input: ListInput) {
  const page = Math.max(1, Math.floor(Number(input.page) || 1))
  const pageSize = Math.min(100, Math.max(10, Math.floor(Number(input.pageSize) || 50)))
  return { page, pageSize }
}
const statusClause = (status?: string) => status === 'ativo' ? ' AND ativo' : status === 'inativo' ? ' AND NOT ativo' : ''

export async function listUnits(tenantId: number, input: ListInput) {
  const { page, pageSize } = paging(input)
  const query = String(input.query ?? '').trim()
  const rows = await runQuery<Record<string, unknown>>(
    `SELECT id::text, nome, abreviacao, ativo, count(*) OVER ()::int AS __total,
       (SELECT count(*)::int FROM erp.produtos p WHERE p.empresa_id = u.empresa_id AND upper(btrim(p.unidade_medida)) = u.abreviacao AND p.excluido_em IS NULL) AS produtos
     FROM erp.unidades_medida u WHERE empresa_id = $1 AND excluido_em IS NULL
       AND ($2::text = '' OR concat_ws(' ', nome, abreviacao) ILIKE '%' || $2 || '%')${statusClause(input.status)}
     ORDER BY abreviacao ASC LIMIT $3 OFFSET $4`,
    [tenantId, query, pageSize, (page - 1) * pageSize])
  return {
    records: rows.map(row => ({ id: String(row.id), nome: String(row.nome), abreviacao: String(row.abreviacao), produtos: Number(row.produtos ?? 0), status: row.ativo ? 'ativo' : 'inativo' })),
    total: Number(rows[0]?.__total ?? 0), page, pageSize,
  }
}

/** Abreviação padronizada: maiúsculas, até 12 letras ou números (UN, KG, M2). */
export function unitAbbreviation(value: unknown) {
  const unit = String(value ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{1,12}$/.test(unit)) throw new ErpDomainError('VALIDATION_ERROR', 'Informe a abreviação com até 12 letras ou números, como UN, KG ou M2.', 422)
  return unit
}

function unitValues(input: Record<string, unknown>) {
  const nome = String(input.nome ?? '').trim()
  if (!nome) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o nome da unidade de medida.', 422)
  return { nome: nome.slice(0, 120), abreviacao: unitAbbreviation(input.abreviacao), ativo: input.status !== 'inativo' }
}

const duplicate = (error: unknown, message: string) => {
  if ((error as { code?: string })?.code === '23505') throw new ErpDomainError('CONFLICT', message, 409)
  throw error
}

export async function createUnit(tenantId: number, actorId: number, input: Record<string, unknown>) {
  const v = unitValues(input)
  const rows = await runQuery<{ id: string }>(
    `INSERT INTO erp.unidades_medida (empresa_id, nome, abreviacao, ativo, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id::text`,
    [tenantId, v.nome, v.abreviacao, v.ativo, actorId]).catch(error => duplicate(error, `Já existe a unidade ${v.abreviacao}.`))
  return { id: rows[0].id }
}

export async function updateUnit(tenantId: number, actorId: number, id: number, input: Record<string, unknown>) {
  const v = unitValues(input)
  const current = await runQuery<{ abreviacao: string }>('SELECT abreviacao FROM erp.unidades_medida WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL', [tenantId, id])
  if (!current[0]) throw new ErpDomainError('NOT_FOUND', 'Unidade de medida não encontrada.', 404)
  // A abreviação é o que o produto guarda: não muda enquanto algum produto usa a unidade.
  if (current[0].abreviacao !== v.abreviacao) {
    const used = await runQuery('SELECT 1 FROM erp.produtos WHERE empresa_id = $1 AND upper(btrim(unidade_medida)) = $2 AND excluido_em IS NULL LIMIT 1', [tenantId, current[0].abreviacao])
    if (used.length) throw new ErpDomainError('UNIT_IN_USE', `A abreviação ${current[0].abreviacao} está em uso por produtos; altere só o nome.`, 409)
  }
  await runQuery(
    `UPDATE erp.unidades_medida SET nome = $3, abreviacao = $4, ativo = $5, atualizado_por = $6 WHERE empresa_id = $1 AND id = $2`,
    [tenantId, id, v.nome, v.abreviacao, v.ativo, actorId]).catch(error => duplicate(error, `Já existe a unidade ${v.abreviacao}.`))
  return { id: String(id) }
}

/** Produto salvo com uma unidade fora da lista (API, importação): a unidade entra na lista. */
export async function registerUnit(client: Query, tenantId: number, actorId: number, abbreviation: string) {
  await client.query(
    `INSERT INTO erp.unidades_medida (empresa_id, nome, abreviacao, criado_por, atualizado_por) VALUES ($1, $2, $2, $3, $3) ON CONFLICT DO NOTHING`,
    [tenantId, abbreviation, actorId])
}

// ---------------------------------------------------------------- marcas

export async function listBrands(tenantId: number, input: ListInput) {
  const { page, pageSize } = paging(input)
  const query = String(input.query ?? '').trim()
  const rows = await runQuery<Record<string, unknown>>(
    `SELECT id::text, nome, ativo, count(*) OVER ()::int AS __total,
       (SELECT count(*)::int FROM erp.produtos p WHERE p.empresa_id = m.empresa_id AND p.marca_id = m.id AND p.excluido_em IS NULL) AS produtos
     FROM erp.marcas m WHERE empresa_id = $1 AND excluido_em IS NULL
       AND ($2::text = '' OR nome ILIKE '%' || $2 || '%')${statusClause(input.status)}
     ORDER BY lower(nome) ASC, id ASC LIMIT $3 OFFSET $4`,
    [tenantId, query, pageSize, (page - 1) * pageSize])
  return {
    records: rows.map(row => ({ id: String(row.id), nome: String(row.nome), produtos: Number(row.produtos ?? 0), status: row.ativo ? 'ativo' : 'inativo' })),
    total: Number(rows[0]?.__total ?? 0), page, pageSize,
  }
}

function brandValues(input: Record<string, unknown>) {
  const nome = String(input.nome ?? '').trim()
  if (!nome) throw new ErpDomainError('VALIDATION_ERROR', 'Informe o nome da marca.', 422)
  return { nome: nome.slice(0, 120), ativo: input.status !== 'inativo' }
}

export async function createBrand(tenantId: number, actorId: number, input: Record<string, unknown>) {
  const v = brandValues(input)
  const rows = await runQuery<{ id: string }>(
    `INSERT INTO erp.marcas (empresa_id, nome, ativo, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $4) RETURNING id::text`,
    [tenantId, v.nome, v.ativo, actorId]).catch(error => duplicate(error, `Já existe a marca ${v.nome}.`))
  return { id: rows[0].id }
}

export async function updateBrand(tenantId: number, actorId: number, id: number, input: Record<string, unknown>) {
  const v = brandValues(input)
  const rows = await runQuery<{ id: string }>(
    `UPDATE erp.marcas SET nome = $3, ativo = $4, atualizado_por = $5 WHERE empresa_id = $1 AND id = $2 AND excluido_em IS NULL RETURNING id::text`,
    [tenantId, id, v.nome, v.ativo, actorId]).catch(error => duplicate(error, `Já existe a marca ${v.nome}.`))
  if (!rows[0]) throw new ErpDomainError('NOT_FOUND', 'Marca não encontrada.', 404)
  return { id: rows[0].id }
}

/** Marca do produto: vazio ou "sem_marca" (opção da tela) limpa; um id precisa ser marca ativa desta empresa. */
export async function productBrand(client: Query, tenantId: number, value: unknown) {
  if (value === '' || value === null || value === undefined || value === 'sem_marca') return null
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw new ErpDomainError('VALIDATION_ERROR', 'Marca inválida.', 422)
  const found = await client.query('SELECT 1 FROM erp.marcas WHERE empresa_id = $1 AND id = $2 AND ativo AND excluido_em IS NULL', [tenantId, id])
  if (!found.rows[0]) throw new ErpDomainError('VALIDATION_ERROR', 'Marca não encontrada ou inativa.', 422)
  return id
}
