import { NextResponse } from 'next/server'

import { authRoleCanAccess, resolveAuthTenant } from '@/products/auth/server/authTenantResolver'
import { lerConfirmacoes, salvarPiso, salvarPreferencia, ultimasAcoesDaIa } from '@/products/mcpcore/application/confirmacoes'
import { normalizarPiso, normalizarPreferencia } from '@/products/mcpcore/shared/confirmacoes'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const runtime = 'nodejs'

// Configurações › IA e chat: quando a IA mostra prévia antes de gravar no ERP.
async function estado(tenantId: number, userId: number, role: string) {
  const [{ pessoa, piso }, acoes] = await Promise.all([lerConfirmacoes(tenantId, userId), ultimasAcoesDaIa(tenantId, userId).catch(() => [])])
  return { pessoa, piso, podeDefinirMinimo: authRoleCanAccess(role, 'manage'), acoes }
}

export async function GET() {
  const tenant = await resolveAuthTenant()
  if (!tenant) return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })
  try {
    return NextResponse.json(await estado(tenant.tenantId, tenant.sharedUserId, tenant.role))
  } catch {
    return NextResponse.json({ error: 'Não foi possível carregar as configurações da IA.' }, { status: 503 })
  }
}

// { nivel, areas } salva a escolha da pessoa; { piso } salva o mínimo da empresa (só dono ou administrador).
export async function PUT(request: Request) {
  const tenant = await resolveAuthTenant()
  if (!tenant) return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 })
  const body = (await request.json().catch(() => ({}))) as { nivel?: unknown; areas?: unknown; piso?: unknown }
  try {
    if (body.piso !== undefined) {
      if (!authRoleCanAccess(tenant.role, 'manage')) return NextResponse.json({ error: 'Só dono ou administrador define o mínimo da empresa.' }, { status: 403 })
      await salvarPiso(tenant.tenantId, tenant.sharedUserId, normalizarPiso(body.piso))
    }
    if (body.nivel !== undefined || body.areas !== undefined) await salvarPreferencia(tenant.tenantId, tenant.sharedUserId, normalizarPreferencia(body))
    return NextResponse.json(await estado(tenant.tenantId, tenant.sharedUserId, tenant.role))
  } catch {
    return NextResponse.json({ error: 'Não foi possível salvar as configurações da IA.' }, { status: 503 })
  }
}
