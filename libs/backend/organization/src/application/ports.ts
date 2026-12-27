import type { Invitation, InvitationRole } from "../domain/invitation.policy";
import type { Member, MembershipRole } from "../domain/membership.policy";

export type Organization = { id: string; name: string; status: string };
export type Receipt<T> = { body: T; status: number; replayed: boolean };
export type Creation = { actorId: string; key?: string } & (
  | { operation: "CREATE_ORGANIZATION"; orgId: null; body: { name: string } }
  | { operation: "CREATE_INVITATION"; orgId: string; body: { email: string; role: InvitationRole } }
);

export interface Provisioning {
  createOwnedOrganization(name: string, actorId: string): Promise<Organization>;
  openWallet(orgId: string): Promise<void>;
}

export interface MembershipAccess {
  lockRole(actorId: string, orgId: string): Promise<MembershipRole | undefined>;
}

export interface OrganizationTransaction extends Provisioning, MembershipAccess {
  execute<T extends object>(command: Creation, apply: () => Promise<T>): Promise<Receipt<T>>;
  lockMember(orgId: string, userId: string): Promise<Member | undefined>;
  saveMember(member: Member): Promise<void>;
  signalMembership(orgId: string): Promise<void>;
  createInvitation(
    orgId: string,
    actorId: string,
    email: string,
    role: InvitationRole,
    token: string,
  ): Promise<string>;
  claimInvitation(token: string, actorId: string): Promise<Invitation | undefined>;
  activate(orgId: string, actorId: string, role: InvitationRole): Promise<string | undefined>;
  revokeInvitation(id: string, orgId: string): Promise<boolean>;
  audit(entry: {
    actorId: string;
    orgId: string;
    entityId: string;
    entityType: "organization" | "membership" | "invitation";
    action:
      | "ORGANIZATION_CREATED"
      | "ROLE_CHANGED"
      | "MEMBERSHIP_REVOKED"
      | "INVITATION_CREATED"
      | "INVITATION_ACCEPTED"
      | "INVITATION_REVOKED";
    changes: Record<string, unknown> | null;
  }): Promise<void>;
}
