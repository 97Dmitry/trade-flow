import type { EntityManager } from "typeorm";
import { DemoCredits } from "./application/credit-demo";
import { Money } from "./domain";
import {
  PostgresJournal,
  PgWalletRepository,
  requireTransaction,
} from "./infrastructure/persistence";

export function createDemoCredits(m: EntityManager) {
  requireTransaction(m);

  return new DemoCredits(new PgWalletRepository(m), new PostgresJournal(m));
}

// Предварительный выбор покупателя. При ставке кошелёк проверяется заново под блокировкой.
export async function demoBalances(m: EntityManager, bots: string[]) {
  const rows = await m.query<{ orgId: string; available: string; currency: string }[]>(
    `
      SELECT
        org_id "orgId",
        available_minor available,
        currency
      FROM wallets
      WHERE org_id = ANY($1::uuid[])
    `,
    [bots],
  );
  if (rows.length !== bots.length) throw new Error("Missing demo wallet");

  return new Map(rows.map((row) => [row.orgId, Money.balance(row.available, row.currency).minor]));
}
