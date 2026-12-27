import { requireInvitation } from "../domain/invitation.policy";
import { assertAssignable, OrganizationError } from "../domain/membership.policy";
import type { OrganizationTransaction } from "./ports";

export async function acceptInvitation(
  tx: OrganizationTransaction,
  token: string,
  actorId: string,
) {
  const invitation = await tx.claimInvitation(token, actorId);

  requireInvitation(invitation);
  const { orgId, orgName, role } = invitation;

  assertAssignable(role);
  const memberId = await tx.activate(orgId, actorId, role);
  if (!memberId) throw new OrganizationError("conflict", "Членство уже активно");
  await tx.audit({
    actorId,
    orgId,
    action: "INVITATION_ACCEPTED",
    entityType: "membership",
    entityId: memberId,
    changes: { role },
  });

  return { orgId, orgName, role };
}
