import type { components } from '../api.js';

export type AuctionChanged = {
  eventId: string;
  auctionId: string;
  version: number;
  reason: 'PUBLISHED' | 'BID_ACCEPTED' | 'SOLD' | 'UNSOLD' | 'CANCELLED';
  amountMinor: string;
  bidCount: number;
  endsAt: string;
  status: Exclude<components['schemas']['Auction']['status'], 'DRAFT'>;
  occurredAt: string;
};
export type WalletChanged = { eventId: string; version: string };
export type NotificationsChanged = { eventId: string };
export type SubscriptionAck =
  | { ok: true }
  | { ok: false; code: 'VALIDATION_ERROR' | 'NOT_FOUND' | 'FORBIDDEN' | 'RETRYABLE' };
export type OrganizationSubscription = { organizationId: string };
export type AuctionSubscription = OrganizationSubscription & { auctionId: string };
type Reply = (result: SubscriptionAck) => void;

export interface ClientToServerEvents {
  'auction.subscribe': (input: AuctionSubscription, ack: Reply) => void;
  'org.subscribe': (input: OrganizationSubscription, ack: Reply) => void;
  'auction.unsubscribe': () => void;
}
export interface ServerToClientEvents {
  'auction.changed': (data: AuctionChanged) => void;
  'wallet.changed': (data: WalletChanged) => void;
  'notifications.changed': (data: NotificationsChanged) => void;
}
