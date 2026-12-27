import { Module, type DynamicModule } from "@nestjs/common";
import type { EncodeRefusal } from "../infrastructure/persistence/pg-auction-transaction";
import { UnitOfWork, TimeService } from "@tradeflow/platform";
import { PlatformModule } from "@tradeflow/platform/nest";
import { AuctionCommands } from "../application/auction-commands";
import { AuctionTransactions } from "../application/ports/auction-transaction.port";
import { PlaceBidHandler } from "../application/place-bid/place-bid.handler";
import { AuctionQueries } from "../application/queries/auction.queries";
import { GetDeal } from "../application/queries/get-deal";
import { PgDealReader } from "../infrastructure/queries/pg-deal-reader";
import { PgAuctionReader } from "../infrastructure/queries/pg-auction-reader";
import { AuctionTransactionsModule } from "./auction-transactions.module";

@Module({
  imports: [PlatformModule],
  providers: [
    {
      provide: AuctionCommands,
      inject: [AuctionTransactions],
      useFactory: (tx: AuctionTransactions) => new AuctionCommands(tx),
    },
    {
      provide: PlaceBidHandler,
      inject: [AuctionTransactions],
      useFactory: (tx: AuctionTransactions) => new PlaceBidHandler(tx),
    },
    {
      provide: AuctionQueries,
      inject: [UnitOfWork, TimeService],
      useFactory: (unit: UnitOfWork, clock: TimeService) =>
        new AuctionQueries(new PgAuctionReader(unit, clock)),
    },
    { provide: GetDeal, useFactory: () => new GetDeal(new PgDealReader()) },
  ],
  exports: [AuctionCommands, PlaceBidHandler, AuctionQueries, GetDeal],
})
export class AuctionApiModule {
  static register(encodeRefusal?: EncodeRefusal): DynamicModule {
    return {
      module: AuctionApiModule,
      imports: [AuctionTransactionsModule.register(encodeRefusal)],
    };
  }
}
