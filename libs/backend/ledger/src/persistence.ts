import { HoldEntity } from './infrastructure/persistence/entities/hold.orm-entity';
import { WalletEntity } from './infrastructure/persistence/entities/wallet.orm-entity';
import { LedgerAccountEntity } from './infrastructure/persistence/entities/ledger-account.orm-entity';
import { JournalEntryEntity } from './infrastructure/persistence/entities/journal-entry.orm-entity';
import { JournalTransactionEntity } from './infrastructure/persistence/entities/journal-transaction.orm-entity';

export const ledgerEntities = [
  WalletEntity,
  HoldEntity,
  LedgerAccountEntity,
  JournalTransactionEntity,
  JournalEntryEntity,
];
