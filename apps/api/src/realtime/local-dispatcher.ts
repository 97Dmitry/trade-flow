import { Injectable } from "@nestjs/common";
import type { OutboxDispatcher, RedisStreamMessage } from "@tradeflow/platform";
import { AuctionGateway } from "./auction.gateway";

@Injectable()
export class LocalDispatcher implements OutboxDispatcher {
  readonly streams = ["auction", "wallet", "notifications", "membership"] as const;

  constructor(private readonly gateway: AuctionGateway) {}

  dispatch(message: RedisStreamMessage): void {
    const { stream, aggregateId, eventId, version, occurredAt } = message;
    const payload = { ...message.payload, eventId, version, occurredAt };

    switch (stream) {
      case "auction":
        this.gateway.publishToAuctionRoom(aggregateId, "auction.changed", {
          ...payload,
          version: Number(version),
        });
        break;
      case "wallet":
        this.gateway.publishToOrgRoom(aggregateId, "wallet.changed", payload);
        break;
      case "notifications":
        this.gateway.publishToUser(aggregateId, "notifications.changed", payload);
        break;
      case "membership":
        this.gateway.publishToOrgRoom(aggregateId, "membership.revoked", payload);
        break;
    }
  }
}
