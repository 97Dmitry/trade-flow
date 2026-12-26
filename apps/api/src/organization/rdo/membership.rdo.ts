import type { MembershipRole } from '../../common/types';

export interface MembershipViewRDO {
  id: string;
  orgId: string;
  orgName: string;
  userId: string;
  userEmail: string;
  userDisplayName: string;
  role: MembershipRole;
  status: string;
}
