import { requireRole, type MembershipRole } from '../domain/membership.policy';
import type { MembershipAccess } from './ports';

export async function lockMembership(
  access: MembershipAccess,
  actorId: string,
  orgId: string,
  roles: readonly MembershipRole[],
) {
  requireRole(await access.lockRole(actorId, orgId), roles);
}
