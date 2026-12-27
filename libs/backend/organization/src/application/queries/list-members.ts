import type { Page } from "@tradeflow/platform";
import type { OrganizationReader } from "../read-models";
import { OrganizationError } from "../../domain/membership.policy";

export async function listMembers(
  reader: OrganizationReader,
  orgId: string,
  actorId: string,
  q: Page,
) {
  const member = await reader.getMembership(actorId, orgId);
  if (member?.role !== "OWNER")
    throw new OrganizationError("missing", "Организация не найдена или доступ запрещён");

  return reader.members(orgId, q);
}
