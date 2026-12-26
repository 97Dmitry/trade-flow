import { requireInvitation } from '../domain/invitation.policy';
import { lockMembership } from './lock-membership';
import type { OrganizationTransaction } from './ports';

export async function revokeInvitation(
  tx: OrganizationTransaction,
  id: string,
  actorId: string,
  orgId: string,
) {
  await lockMembership(tx, actorId, orgId, ['OWNER']);
  requireInvitation(await tx.revokeInvitation(id, orgId));
  await tx.audit({
    actorId,
    orgId,
    action: 'INVITATION_REVOKED',
    entityType: 'invitation',
    entityId: id,
    changes: null,
  });
}
