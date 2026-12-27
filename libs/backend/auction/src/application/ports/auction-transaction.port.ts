import type { LedgerOperations } from "@tradeflow/ledger";
import type { ParticipantNotice } from "@tradeflow/notifications";
import type { CommandReceipt } from "@tradeflow/platform";
import type { AuctionChanged, AuctionAggregate, Leader } from "../../domain";
import type { AuctionRepository, RecordedDeal } from "./auction-repository.port";

export interface AuctionAudit {
  actorId: string | null;
  orgId: string;
  requestId: string | null;
  entityId: string;
  action: string;
  changes: Record<string, unknown>;
}

export interface AuctionTransaction {
  auctions: AuctionRepository;
  ledger: Pick<LedgerOperations, "lockForBid" | "replaceHold" | "settle">;
  clock: { now(): Promise<number> };
  newId(): string;
  lockAndCheckMembership(actorId: string, orgId: string): Promise<boolean>;
  audit: { append(entry: AuctionAudit): Promise<void> };
  notifications: { record(...events: ParticipantNotice[]): Promise<void> };
  integration: {
    append(auction: AuctionAggregate, bid?: Leader, deal?: RecordedDeal): Promise<void>;
  };
  outbox: {
    append(
      event: AuctionChanged | null,
      wallets?: readonly { orgId: string; version: string }[],
    ): Promise<string>;
  };
}

export interface AuctionAction {
  operation: "PLACE_BID" | "CREATE_AUCTION" | "EDIT_AUCTION" | "PUBLISH_AUCTION" | "CANCEL_AUCTION";
  auctionId?: string;
  actorId: string;
  orgId: string;
  key?: string;
  requestId?: string;
  body: object;
}
export type AuctionFailure = { code: string; message: string; requestId: string; details?: object };

export class AuctionNotFound extends Error {}

export abstract class AuctionTransactions {
  /** Блокировка членства → квитанция или вызов сценария → фиксация результата. */
  abstract execute<T extends object>(
    action: AuctionAction,
    handle: (tx: AuctionTransaction) => Promise<T>,
  ): Promise<CommandReceipt<T | AuctionFailure>>;
  abstract run<T>(handle: (tx: AuctionTransaction) => Promise<T>): Promise<T>;
}
