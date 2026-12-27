import { assertAssignable, OrganizationError, type MembershipRole } from "./membership.policy";

export type InvitationRole = Exclude<MembershipRole, "OWNER">;
export type Invitation = { id: string; orgId: string; orgName: string; role: InvitationRole };

export function invitationTerms(email: string, role: InvitationRole) {
  assertAssignable(role);
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new OrganizationError("invalid", "Укажите email");

  return { email: normalized, role };
}

export function requireInvitation(available: Invitation | boolean | undefined): asserts available {
  if (!available) throw new OrganizationError("missing", "Приглашение недоступно");
}
