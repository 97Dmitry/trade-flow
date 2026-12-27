import { changeMember, type MembershipRole } from "../domain/membership.policy";
import { lockMembership } from "./lock-membership";
import type { OrganizationTransaction } from "./ports";

export async function changeMembership(
  tx: OrganizationTransaction,
  orgId: string,
  userId: string,
  actorId: string,
  change: { role: MembershipRole } | null,
) {
  await lockMembership(tx, actorId, orgId, ["OWNER"]);
  const next = changeMember(await tx.lockMember(orgId, userId), actorId, change);

  await tx.saveMember(next);
  await tx.signalMembership(orgId);
  await tx.audit({
    actorId,
    orgId,
    action: change === null ? "MEMBERSHIP_REVOKED" : "ROLE_CHANGED",
    entityType: "membership",
    entityId: next.id,
    changes: { role: next.role, status: next.status },
  });

  return next;
}

export function changeRole(
  tx: OrganizationTransaction,
  orgId: string,
  userId: string,
  role: MembershipRole,
  actorId: string,
) {
  return changeMembership(tx, orgId, userId, actorId, { role });
}
