import { Module } from '@nestjs/common';
import { AuctionController, CategoryController } from './controllers/auction.controller';
import { AuctionService } from './services/auction.service';
import { AuctionQueries } from './services/auction.queries';
import { BidService } from './services/bid.service';
import { TradingModule } from './trading.module';

@Module({
  imports: [TradingModule],
  controllers: [AuctionController, CategoryController],
  providers: [AuctionService, AuctionQueries, BidService],
  exports: [AuctionQueries],
})
export class AuctionModule {}
