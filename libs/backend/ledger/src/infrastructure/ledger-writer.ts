import type { EntityManager } from "typeorm";
import { TransactionLedger, type LedgerOperations } from "../application";
import { PostgresJournal, PgWalletRepository, requireTransaction } from "./persistence";

export class LedgerWriter {
  inTransaction(m: EntityManager): LedgerOperations {
    requireTransaction(m);

    return new TransactionLedger(new PgWalletRepository(m), new PostgresJournal(m));
  }
}
