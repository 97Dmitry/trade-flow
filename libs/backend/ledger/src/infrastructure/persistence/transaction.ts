import type { EntityManager } from "typeorm";

export function requireTransaction(m: EntityManager) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Ledger requires an active transaction");

  return m;
}
