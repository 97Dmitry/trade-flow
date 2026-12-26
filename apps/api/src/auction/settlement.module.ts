import { Module } from '@nestjs/common';
import { TradingModule } from './trading.module';
import { AuctionClosingWorker } from './services/auction-closing.worker';

@Module({
  imports: [TradingModule],
  providers: [AuctionClosingWorker],
  exports: [AuctionClosingWorker],
})
export class SettlementModule {}
export { AuctionClosingWorker };
