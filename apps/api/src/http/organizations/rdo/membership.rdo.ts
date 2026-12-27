import type { MembershipView } from "@tradeflow/organization";
import type { ListMembersRDO } from "./list-members.rdo";

export function membershipView(member: MembershipView): ListMembersRDO["items"][number] {
  const { id, orgId, orgName, userId, userEmail, userDisplayName, role, status } = member;

  return { id, orgId, orgName, userId, userEmail, userDisplayName, role, status };
}
