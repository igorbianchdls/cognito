import { withErpHttp } from '@/products/erp/api/http/handler'
import { erpFailure, erpErrorResponse as erpFailureResponse } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseErpBody } from '@/products/erp/api/http/responses'

import { resolveErpApiAccess as resolveErpAccess } from '@/products/erp/api/http/access'
import { exportErpRecords, importErpRows, isImportType } from '@/products/erp/server/core/importRepository'

/** Corpo aceito (também documenta a API v1). */
export const corpoImportar = z.object({fileName:z.string().trim().min(1).max(255).optional(),rows:z.array(z.record(z.string(),z.unknown())).min(1).max(5000)}).strict()

function csvCell(value: unknown) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`
}

 async function handleGET(_request: Request, context: { params: Promise<{ type: string }> }) {
  const tenant = await resolveErpAccess('erp.cadastros.visualizar')
  if (!tenant) return erpFailure('Acesso negado.', 403)
  const { type } = await context.params
  if (!isImportType(type)) return erpFailure('Tipo de exportação inválido.', 404)
  try {
    const records = await exportErpRecords(tenant.tenantId, type)
    const columns = records.length ? Object.keys(records[0]) : ['id']
    const csv = [columns.map(csvCell).join(';'), ...records.map((record) => columns.map((column) => csvCell(record[column])).join(';'))].join('\r\n')
    return new Response(`\uFEFF${csv}`, {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${type}.csv"` },
    })
  } catch (error) {
    return erpFailureResponse(error)
  }
}

 async function handlePOST(request: Request, context: { params: Promise<{ type: string }> }) {
  const tenant = await resolveErpAccess('erp.cadastros.gerenciar')
  if (!tenant) return erpFailure('Acesso negado.', 403)
  const { type } = await context.params
  if (!isImportType(type)) return erpFailure('Tipo de importação inválido.', 404)
  try {
    const body = await parseErpBody(request,corpoImportar)
    const result = await importErpRows({
      tenantId: tenant.tenantId,
      actorId: tenant.sharedUserId,
      type,
      fileName: String(body.fileName || `${type}.csv`),
      rows: Array.isArray(body.rows) ? body.rows : [],
    })
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return erpFailureResponse(error)
  }
}

export const GET = withErpHttp(handleGET, {"operation":"GET /api/erp/importacoes/[type]","authentication":"session","maxBodyBytes":4194304})
export const POST = withErpHttp(handlePOST, {"operation":"POST /api/erp/importacoes/[type]","authentication":"session","maxBodyBytes":4194304})
