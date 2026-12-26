import { Module } from '@nestjs/common';
import { OutboxSubscriber } from '../outbox';
import { AuthModule } from '../auth/auth.module';
import { RealtimeAccess } from './realtime-access';
import { AuctionModule } from '../auction/auction.module';
import { AuctionGateway } from './auction.gateway';
import { EVENT_PUBLISHER } from '../outbox';

@Module({
  imports: [AuthModule, AuctionModule],
  providers: [
    RealtimeAccess,
    OutboxSubscriber,
    AuctionGateway,
    { provide: EVENT_PUBLISHER, useExisting: AuctionGateway },
  ],
  exports: [AuctionGateway, OutboxSubscriber],
})
export class RealtimeModule {}
