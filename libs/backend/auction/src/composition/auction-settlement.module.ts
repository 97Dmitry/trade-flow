import { Module } from "@nestjs/common";
import { AuctionTransactions } from "../application/ports/auction-transaction.port";
import { CloseAuctionHandler } from "../application/close-auction/close-auction.handler";
import { AuctionTransactionsModule } from "./auction-transactions.module";

@Module({
  imports: [AuctionTransactionsModule.register()],
  providers: [
    {
      provide: CloseAuctionHandler,
      inject: [AuctionTransactions],
      useFactory: (tx: AuctionTransactions) => new CloseAuctionHandler(tx),
    },
  ],
  exports: [CloseAuctionHandler],
})
export class AuctionSettlementModule {}
