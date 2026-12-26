import { changeMembership } from './change-role';
import type { OrganizationTransaction } from './ports';

export function revokeMembership(
  tx: OrganizationTransaction,
  orgId: string,
  userId: string,
  actorId: string,
) {
  return changeMembership(tx, orgId, userId, actorId, null);
}
