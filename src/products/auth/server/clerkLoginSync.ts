import { clerkClient } from "@clerk/nextjs/server";

import type { SQLClient } from "@/lib/postgres";
import {
  syncClerkOrganizationInvitation,
  syncClerkOrganizationMembership,
} from "./clerkOrganizationSync";

type JsonRecord = Record<string, unknown>;
export type ClerkLoginMembership = JsonRecord & { organizationId: string };

const PAGE = 100;

/** Empresas da pessoa no Clerk, no mesmo formato dos eventos do webhook. */
export async function listClerkMemberships(
  clerkUserId: string,
): Promise<ClerkLoginMembership[]> {
  const client = await clerkClient();
  const result = await client.users.getOrganizationMembershipList({
    userId: clerkUserId,
    limit: PAGE,
  });
  return result.data.map((membership) => ({
    organizationId: membership.organization.id,
    id: membership.id,
    organization: { id: membership.organization.id },
    role: membership.role,
    public_metadata: membership.publicMetadata,
    private_metadata: membership.privateMetadata,
    public_user_data: { user_id: clerkUserId },
  }));
}

/** Convites aceitos por este e-mail (o do contador libera o portal). Um erro aqui não impede o login. */
export async function listAcceptedInvitations(
  organizationIds: string[],
  email: string,
): Promise<JsonRecord[]> {
  const client = await clerkClient();
  const lists = await Promise.all(
    organizationIds.map((organizationId) =>
      client.organizations
        .getOrganizationInvitationList({
          organizationId,
          status: ["accepted"],
          limit: PAGE,
        })
        .then((result) => result.data)
        .catch(() => []),
    ),
  );
  return lists
    .flat()
    .filter(
      (invitation) =>
        invitation.emailAddress.toLowerCase() === email.trim().toLowerCase(),
    )
    .map((invitation) => ({
      id: invitation.id,
      organization_id: invitation.organizationId,
      email_address: invitation.emailAddress,
      role: invitation.role,
      status: "accepted",
      public_metadata: invitation.publicMetadata,
    }));
}

/**
 * Grava os vínculos que o webhook do Clerk ainda não trouxe. Sem isso, se o aviso atrasar ou não chegar, a pessoa
 * convidada entra e o Otto pede que ela crie uma empresa nova. As regras são as do webhook: a suspensão feita no Otto,
 * o papel e o perfil definidos em Membros continuam valendo.
 */
export async function applyClerkLogin(
  client: Pick<SQLClient, "query">,
  memberships: ClerkLoginMembership[],
  invitations: JsonRecord[],
) {
  for (const membership of memberships) {
    const linked = await syncClerkOrganizationMembership(client, membership);
    if (!linked) continue;
    for (const invitation of invitations)
      if (invitation.organization_id === membership.organizationId)
        await syncClerkOrganizationInvitation(client, invitation);
  }
}
