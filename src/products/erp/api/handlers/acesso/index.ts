import { withErpHttp } from '@/products/erp/api/http/handler'
import { erpFailure } from "@/products/erp/api/http/responses"
import { NextResponse } from 'next/server'
import { normalizeTimeZone } from '@/products/erp/shared/businessDate'

import { estadoDoPdv, noPdv } from '@/products/erp/server/pdv/acesso'
import { resolveErpApiSession as resolveErpSession } from '@/products/erp/api/http/access'

 async function handleGET() {
  const session = await resolveErpSession()
  if (!session) return erpFailure('Não autenticado.', 401)
  // O PDV só aparece no menu de empresa liberada; as rotas dele conferem de novo.
  const temPdv = session.capabilities.some(c => c.startsWith('erp.pdv.')) && (await noPdv({ empresa: session.tenantId, pessoa: session.sharedUserId, supervisor: session.capabilities.includes('erp.pdv.supervisionar') }, () => estadoDoPdv(session.tenantId))).liberado
  return NextResponse.json({ profile: session.erpProfile, capabilities: session.capabilities.filter(c => temPdv || !c.startsWith('erp.pdv.')), fuso_horario: normalizeTimeZone(session.timeZone) })
}

export const GET = withErpHttp(handleGET, {"operation":"GET /api/erp/acesso","authentication":"session","maxBodyBytes":1048576})
