import type { OrganizationTransaction, Provisioning } from "./ports";

export async function provisionOrganization(tx: Provisioning, name: string, actorId: string) {
  const org = await tx.createOwnedOrganization(name, actorId);

  await tx.openWallet(org.id);

  return org;
}

export function createOrganization(
  tx: OrganizationTransaction,
  name: string,
  actorId: string,
  key?: string,
) {
  return tx.execute(
    { operation: "CREATE_ORGANIZATION", actorId, orgId: null, key, body: { name } },
    async () => {
      const org = await provisionOrganization(tx, name, actorId);

      await tx.audit({
        actorId,
        orgId: org.id,
        action: "ORGANIZATION_CREATED",
        entityType: "organization",
        entityId: org.id,
        changes: { name },
      });

      return org;
    },
  );
}
