import { Module } from '@nestjs/common';
import { SettlementModule } from './auction/settlement.module';
import { OutboxModule } from './outbox/outbox.module';
import { OutboxPublisher } from './outbox';

@Module({ imports: [SettlementModule, OutboxModule], providers: [OutboxPublisher] })
export class WorkerModule {}
export { AuctionClosingWorker } from './auction/settlement.module';
