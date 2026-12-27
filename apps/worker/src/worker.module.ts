import { Module } from "@nestjs/common";
import { AuctionSettlementModule } from "@tradeflow/auction/nest";
import { OutboxPublisher } from "@tradeflow/platform";
import { PlatformModule } from "@tradeflow/platform/nest";

@Module({ imports: [PlatformModule, AuctionSettlementModule], providers: [OutboxPublisher] })
export class WorkerModule {}
