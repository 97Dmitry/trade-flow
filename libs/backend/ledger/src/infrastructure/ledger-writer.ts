import type { EntityManager } from "typeorm";
import { TransactionLedger, type LedgerOperations } from "../application/ledger-writer";
import { PostgresJournal } from "./persistence/pg-journal";
import { PgWalletRepository } from "./persistence/pg-wallet.repository";
import { requireTransaction } from "./persistence/transaction";

export class LedgerWriter {
  inTransaction(m: EntityManager): LedgerOperations {
    requireTransaction(m);

    return new TransactionLedger(new PgWalletRepository(m), new PostgresJournal(m));
  }
}
