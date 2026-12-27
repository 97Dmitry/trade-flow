import { Module } from "@nestjs/common";
import { OUTBOX_DISPATCHER, OutboxSubscriber } from "@tradeflow/platform";
import { IdentityModule } from "@tradeflow/identity/nest";
import { auctionContext } from "../bootstrap/register-contexts";
import { RealtimeAccess } from "./realtime-access";
import { AuctionGateway } from "./auction.gateway";
import { LocalDispatcher } from "./local-dispatcher";

@Module({
  imports: [IdentityModule, auctionContext],
  providers: [
    RealtimeAccess,
    OutboxSubscriber,
    AuctionGateway,
    { provide: OUTBOX_DISPATCHER, useClass: LocalDispatcher },
  ],
  exports: [AuctionGateway, OutboxSubscriber],
})
export class RealtimeModule {}
