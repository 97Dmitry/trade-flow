import type { EntityManager } from "typeorm";
import { DemoCredits } from "./application/credit-demo";
import {
  PostgresJournal,
  PgWalletRepository,
  requireTransaction,
} from "./infrastructure/persistence";

export function createDemoCredits(m: EntityManager) {
  requireTransaction(m);

  return new DemoCredits(new PgWalletRepository(m), new PostgresJournal(m));
}
