import type { Member, MembershipRole } from '../domain/membership.policy';
import type { InvitationRole } from '../domain/invitation.policy';
import type { Organization } from './ports';
import type { Page } from '@tradeflow/platform';

export type MyOrganization = Organization & { role: MembershipRole };
export type ActiveMembership = { orgId: string; name: string; role: MembershipRole };
export type MembershipView = Member & {
  orgId: string;
  orgName: string;
  userEmail: string;
  userDisplayName: string;
};
export type PendingInvitation = {
  id: string;
  email: string;
  role: InvitationRole;
  expiresAt: Date;
};
type Result<T> = Promise<{ items: T[]; nextCursor: string | null }>;

export interface OrganizationReader {
  getMembership(userId: string, orgId: string): Promise<ActiveMembership | null>;
  organizations(userId: string, q: Page): Result<MyOrganization>;
  members(orgId: string, q: Page): Result<MembershipView>;
  invitations(orgId: string, q: Page): Result<PendingInvitation>;
}
