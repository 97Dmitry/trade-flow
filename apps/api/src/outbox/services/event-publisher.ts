export interface EventPublisher {
  publishToAuctionRoom(auctionId: string, event: string, data: Record<string, unknown>): void;

  publishToOrgRoom(orgId: string, event: string, data: Record<string, unknown>): void;

  publishToUser(userId: string, event: string, data: Record<string, unknown>): void;
}

export const EVENT_PUBLISHER = Symbol('EVENT_PUBLISHER');
