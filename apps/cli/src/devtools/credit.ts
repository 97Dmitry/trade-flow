import type { INestApplicationContext } from "@nestjs/common";
import { AuditService } from "@tradeflow/audit";
import { lockDemoSession } from "@tradeflow/identity/cli";
import { createDemoCredits } from "@tradeflow/ledger/cli";
import { lockMembership } from "@tradeflow/organization";
import { fingerprint, PgIdempotencyStore, UnitOfWork } from "@tradeflow/platform";

export type Owner = { actorId: string; orgId: string; sessionId: string };
const amountMinor = "15000000";

export function creditWallet(app: INestApplicationContext, owner: Owner, key: string) {
  const { actorId, orgId, sessionId } = owner;

  return app.get(UnitOfWork).run(async (m) => {
    await lockDemoSession(m, sessionId, actorId);
    await lockMembership(m, actorId, orgId, ["OWNER"]);
    const receipt = await app.get(PgIdempotencyStore).execute(
      m,
      {
        actorId,
        orgId,
        key,
        operation: "DEVTOOLS_CREDIT",
        fingerprint: fingerprint("WS", "devtools.credit", { amountMinor }),
        policy: { required: true, retention: "permanent" },
      },
      async () => {
        const { transactionId } = await createDemoCredits(m).credit(
          orgId,
          `devtools:${actorId}:${key}`,
          amountMinor,
        );

        await app.get(AuditService).log(
          {
            actorId,
            orgId,
            requestId: key,
            action: "DEMO_CREDIT",
            entityType: "journal_transaction",
            entityId: transactionId,
            changes: { amountMinor },
          },
          m,
        );

        return { status: 201, body: { transactionId, amountMinor } };
      },
      () => undefined,
    );

    return { ...receipt.body, replayed: receipt.replayed };
  });
}
