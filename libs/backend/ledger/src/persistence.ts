import {
  HoldEntity,
  WalletEntity,
  LedgerAccountEntity,
  JournalEntryEntity,
  JournalTransactionEntity,
} from "./infrastructure/persistence/entities";

export const ledgerEntities = [
  WalletEntity,
  HoldEntity,
  LedgerAccountEntity,
  JournalTransactionEntity,
  JournalEntryEntity,
];
