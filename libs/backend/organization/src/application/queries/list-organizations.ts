import type { Page } from "@tradeflow/platform";
import type { OrganizationReader } from "../read-models";

export function listOrganizations(reader: OrganizationReader, userId: string, q: Page) {
  return reader.organizations(userId, q);
}
