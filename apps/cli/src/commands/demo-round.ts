import { randomBytes, randomUUID } from "node:crypto";
import type { INestApplicationContext } from "@nestjs/common";
import { createDemoDraft } from "@tradeflow/auction/cli";
import { AuditService } from "@tradeflow/audit";
import { createDemoUser, hashPassword } from "@tradeflow/identity/cli";
import { LedgerWriter } from "@tradeflow/ledger";
import { createDemoCredits } from "@tradeflow/ledger/cli";
import { createDemoOrganization } from "@tradeflow/organization/cli";
import { UnitOfWork } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";

export async function provision(
  m: EntityManager,
  app: INestApplicationContext,
  id: string,
  passwordHash: string,
  role: string,
  name: string,
) {
  const email = `${role}-${id}@example.invalid`;
  const actorId = await createDemoUser(m, { email, passwordHash, displayName: name });
  const orgId = await createDemoOrganization(
    m,
    app.get(LedgerWriter),
    `${name} · ${id.slice(0, 8)}`,
    actorId,
  );

  if (role !== "seller") {
    const amountMinor = "15000000";
    const { transactionId } = await createDemoCredits(m).credit(orgId, id, amountMinor);

    await app.get(AuditService).log(
      {
        actorId: null,
        orgId,
        requestId: null,
        action: "DEMO_CREDIT",
        entityType: "journal_transaction",
        entityId: transactionId,
        changes: { amountMinor },
      },
      m,
    );
  }

  return { role, email, orgId, actorId };
}

export async function round(
  app: INestApplicationContext,
  existingSeed?: (m: EntityManager) => Promise<string | null>,
) {
  const id = existingSeed ? "seed" : randomUUID();
  const supplied = process.env.DEMO_ROUND_PASSWORD;
  if (supplied !== undefined && (existingSeed || !/^[a-f0-9]{48}$/.test(supplied)))
    throw Error("Invalid temporary demo credential");

  const password = supplied ?? randomBytes(15).toString("base64url");
  const hash = await hashPassword(password);
  const result = await app.get(UnitOfWork).run(async (m) => {
    const existing = await existingSeed?.(m);

    if (existing) {
      return {
        auctionId: existing,
        existing: true,
        instructions: "Используйте данные первого запуска или создайте новый demo:round.",
      };
    }

    const seller = await provision(m, app, id, hash, "seller", "Север Техника");
    const accounts = [
      seller,
      await provision(m, app, id, hash, "a", "Вектор"),
      await provision(m, app, id, hash, "b", "Контур"),
    ];
    const auctionId = await createDemoDraft(m, seller.orgId, seller.actorId);

    return {
      auctionId,
      accounts,
      ...(supplied ? {} : { password }),
      instructions: "Войдите по email и паролю. Продавец публикует черновик с началом «сейчас».",
    };
  });

  console.log(JSON.stringify({ url: process.env.ALLOWED_ORIGINS?.split(",")[0], ...result }));
}
