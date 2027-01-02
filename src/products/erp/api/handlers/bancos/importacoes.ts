import { NextResponse } from 'next/server'

import { resolveErpApiAccess } from '@/products/erp/api/http/access'
import { withErpHttp } from '@/products/erp/api/http/handler'
import { listBankImports } from '@/products/erp/server/financeiro/bankImportRepository'

// Extratos importados (?conta= filtra uma conta), com o que ainda pode ser desfeito.
async function handleGET(request: Request) {
  const access = await resolveErpApiAccess('erp.financeiro.visualizar')
  const account = Number(new URL(request.url).searchParams.get('conta'))
  return NextResponse.json({ records: await listBankImports(access.tenantId, Number.isInteger(account) && account > 0 ? account : undefined) })
}

export const GET = withErpHttp(handleGET, {"operation":"GET /api/erp/bancos/importacoes","authentication":"session","maxBodyBytes":1048576})
