export type MembershipRole = "OWNER" | "MANAGER" | "TRADER" | "VIEWER";
export type MembershipStatus = "active" | "revoked";
export type Member = { id: string; userId: string; role: MembershipRole; status: MembershipStatus };

export class OrganizationError extends Error {
  constructor(
    readonly reason: "invalid" | "forbidden" | "missing" | "conflict",
    message: string,
  ) {
    super(message);
  }
}

export function requireRole(role: MembershipRole | undefined, allowed: readonly MembershipRole[]) {
  if (!role || !allowed.includes(role))
    throw new OrganizationError("forbidden", "Недостаточно прав");
}

export function assertAssignable(role: MembershipRole) {
  if (!["MANAGER", "TRADER", "VIEWER"].includes(role))
    throw new OrganizationError("invalid", "Смена владельца запрещена");
}

export function changeMember(
  member: Member | undefined,
  actorId: string,
  change: { role: MembershipRole } | null,
): Member {
  if (!member || member.status !== "active")
    throw new OrganizationError("missing", "Членство не найдено");
  if (member.userId === actorId || member.role === "OWNER")
    throw new OrganizationError("invalid", "Смена владельца запрещена");
  if (change === null) return { ...member, status: "revoked" };
  assertAssignable(change.role);

  return { ...member, role: change.role };
}
