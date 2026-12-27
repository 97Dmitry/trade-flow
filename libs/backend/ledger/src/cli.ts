import type { EntityManager } from "typeorm";
import { DemoCredits } from "./application/credit-demo";
import { PostgresJournal } from "./infrastructure/persistence/pg-journal";
import { PgWalletRepository } from "./infrastructure/persistence/pg-wallet.repository";
import { requireTransaction } from "./infrastructure/persistence/transaction";

export function createDemoCredits(m: EntityManager) {
  requireTransaction(m);

  return new DemoCredits(new PgWalletRepository(m), new PostgresJournal(m));
}
