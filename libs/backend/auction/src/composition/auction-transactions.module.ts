import { Module, type DynamicModule } from '@nestjs/common';
import { AuditService } from '@tradeflow/audit';
import { AuditModule } from '@tradeflow/audit/nest';
import { LedgerWriter } from '@tradeflow/ledger';
import { LedgerModule } from '@tradeflow/ledger/nest';
import { OutboxService, PgIdempotencyStore, TimeService, UnitOfWork } from '@tradeflow/platform';
import { PlatformModule } from '@tradeflow/platform/nest';
import { AuctionTransactions } from '../application/ports/auction-transaction.port';
import {
  PgAuctionTransactions,
  type EncodeRefusal,
} from '../infrastructure/persistence/pg-auction-transaction';

@Module({
  imports: [PlatformModule, LedgerModule, AuditModule],
})
export class AuctionTransactionsModule {
  static register(encodeRefusal?: EncodeRefusal): DynamicModule {
    return {
      module: AuctionTransactionsModule,
      providers: [
        {
          provide: AuctionTransactions,
          inject: [
            UnitOfWork,
            PgIdempotencyStore,
            LedgerWriter,
            TimeService,
            OutboxService,
            AuditService,
          ],
          useFactory: (
            unit: UnitOfWork,
            store: PgIdempotencyStore,
            ledger: LedgerWriter,
            clock: TimeService,
            outbox: OutboxService,
            audit: AuditService,
          ) => new PgAuctionTransactions(unit, store, ledger, clock, outbox, audit, encodeRefusal),
        },
      ],
      exports: [AuctionTransactions],
    };
  }
}
