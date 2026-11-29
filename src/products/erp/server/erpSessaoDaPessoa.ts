// A sessão do ERP de uma pessoa numa empresa, sem o login do navegador: para a chave de API (quem a criou, na empresa
// em que foi criada) e para o conector. Mesmas regras da tela: vínculo ativo, empresa ativa, perfil e capacidades.
import { runQuery } from '@/lib/postgres'
import { effectiveCapabilities } from '@/products/auth/server/accessPolicy'
import type { AuthTenantRole } from '@/products/auth/shared/authContracts'
import { normalizeTimeZone } from '@/products/erp/shared/businessDate'
import type { ErpAccessProfile, ErpCapability } from '@/products/erp/shared/professionalContracts'
import type { ErpAccessContext } from './erpAccess'

type Linha = { usuario_id: string; email: string | null; full_name: string | null; avatar_url: string | null; empresa_id: string; empresa: string; slug: string | null
  clerk_organization_id: string | null; clerk_organization_slug: string | null; clerk_membership_id: string | null; fuso_horario: string | null; role: AuthTenantRole
  perfil: ErpAccessProfile | null; capabilities: ErpCapability[] | null }

/** Pessoa (id do Clerk) numa empresa (id da organização do Clerk ou id da empresa no ERP). Nulo se não tem acesso. */
export async function sessaoErpDaPessoa(clerkUserId: string, empresa: { clerkOrganizationId: string } | { empresaId: number }): Promise<ErpAccessContext | null> {
  const porOrg = 'clerkOrganizationId' in empresa
  const [r] = await runQuery<Linha>(`SELECT u.id::text AS usuario_id, u.email::text, u.full_name::text, u.avatar_url::text, e.id::text AS empresa_id, e.name AS empresa, e.slug,
      e.clerk_organization_id, e.clerk_organization_slug, m.clerk_membership_id, e.fuso_horario, m.role, m.perfil_acesso_id AS perfil,
      COALESCE(array_agg(p.capability) FILTER (WHERE p.capability IS NOT NULL), ARRAY[]::text[]) AS capabilities
    FROM shared.usuarios u
    JOIN shared.usuarios_empresas m ON m.usuario_id = u.id
    JOIN shared.empresas e ON e.id = m.empresa_id
    LEFT JOIN shared.permissoes_perfil p ON p.perfil_acesso_id = m.perfil_acesso_id
    WHERE u.clerk_user_id = $1 AND ${porOrg ? 'e.clerk_organization_id = $2' : 'e.id = $2::bigint'}
      AND u.status = 'active' AND m.status = 'active' AND NOT coalesce(m.suspenso_localmente, false) AND e.status = 'active'
      AND m.role IN ('owner', 'admin', 'member', 'viewer')
    GROUP BY u.id, e.id, m.clerk_membership_id, m.role, m.perfil_acesso_id`, [clerkUserId, porOrg ? empresa.clerkOrganizationId : String(empresa.empresaId)])
  if (!r) return null
  return {
    authMode: 'clerk', clerkUserId, sharedUserId: Number(r.usuario_id), email: r.email ?? '', fullName: r.full_name, avatarUrl: r.avatar_url,
    clerkMembershipId: r.clerk_membership_id, clerkOrganizationId: r.clerk_organization_id, clerkOrganizationSlug: r.clerk_organization_slug,
    tenantId: Number(r.empresa_id), tenantName: r.empresa, tenantSlug: r.slug, role: r.role,
    erpProfile: r.perfil || (r.role === 'owner' || r.role === 'admin' ? 'administrador' : 'consulta'),
    capabilities: effectiveCapabilities(r.role, r.capabilities || []), timeZone: normalizeTimeZone(r.fuso_horario),
  }
}
