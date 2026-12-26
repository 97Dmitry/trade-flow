import { Injectable } from '@nestjs/common';
import { checkSessionMemberships, type MembershipRole } from '@tradeflow/organization';

export type Access = MembershipRole | 'SESSION';

@Injectable()
export class RealtimeAccess {
  readonly check = checkSessionMemberships;

  canReceiveWallet(role: Access) {
    return role === 'OWNER' || role === 'TRADER';
  }
}
