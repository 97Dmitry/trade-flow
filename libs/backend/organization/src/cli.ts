import type { EntityManager } from "typeorm";
import type { LedgerWriter } from "@tradeflow/ledger";
import { provisionOrganization } from "./application/create-organization";
import { provisioning } from "./infrastructure/organization-commands";
import { PgMembershipRepository } from "./infrastructure/persistence/pg-membership.repository";

export async function createDemoOrganization(
  m: EntityManager,
  ledger: LedgerWriter,
  name: string,
  actorId: string,
) {
  const org = await provisionOrganization(
    provisioning(m, ledger, new PgMembershipRepository(m)),
    name,
    actorId,
  );

  return org.id;
}
