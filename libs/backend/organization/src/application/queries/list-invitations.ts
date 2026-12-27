import type { Page } from "@tradeflow/platform";
import type { OrganizationReader } from "../read-models";
import { requireRole } from "../../domain/membership.policy";

export async function listInvitations(
  reader: OrganizationReader,
  orgId: string,
  actorId: string,
  q: Page,
) {
  const member = await reader.getMembership(actorId, orgId);

  requireRole(member?.role, ["OWNER"]);

  return reader.invitations(orgId, q);
}
