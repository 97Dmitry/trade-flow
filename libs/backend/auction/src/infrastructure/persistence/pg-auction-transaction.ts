import { randomUUID } from "node:crypto";
import { HoldInvariantError, LedgerWriter } from "@tradeflow/ledger";
import { AuditService } from "@tradeflow/audit";
import { notifyParticipants } from "@tradeflow/notifications";
import { lockMembership, isActiveMember } from "@tradeflow/organization";
import {
  UnitOfWork,
  TimeService,
  PgIdempotencyStore,
  OutboxService,
  metrics,
  current,
  log,
} from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import {
  AuctionTransactions,
  type AuctionTransaction,
  type AuctionAction,
} from "../../application/ports/auction-transaction.port";
import { publishChanges } from "../events/auction-outbox.mapper";
import { appendTransition } from "../events/integration.mapper";
import { PgAuctionRepository } from "./pg-auction.repository";
import { commandKey } from "./command-receipt";
import type { AuctionFailure } from "../../application/ports/auction-transaction.port";
import type { StoredResult } from "@tradeflow/platform";

export type EncodeRefusal = (
  error: unknown,
  requestId?: string,
) => StoredResult<AuctionFailure> | undefined;

export class PgAuctionTransactions extends AuctionTransactions {
  constructor(
    private unit: UnitOfWork,
    private receipts: PgIdempotencyStore,
    private ledger: LedgerWriter,
    private clock: TimeService,
    private outbox: OutboxService,
    private audit: AuditService,
    private encodeRefusal?: EncodeRefusal,
  ) {
    super();
  }

  private bind(m: EntityManager): AuctionTransaction {
    return {
      auctions: new PgAuctionRepository(m),
      ledger: this.ledger.inTransaction(m),
      clock: { now: async () => (await this.clock.now(m)).getTime() },
      newId: randomUUID,
      outbox: { append: (event, wallets) => publishChanges(m, this.outbox, event, wallets) },
      audit: { append: (entry) => this.audit.log({ ...entry, entityType: "auction" }, m) },
      lockAndCheckMembership: (actor, org) => isActiveMember(m, actor, org),
      notifications: { record: (...notices) => notifyParticipants(m, ...notices) },
      integration: { append: (lot, bid, deal) => appendTransition(m, lot, bid, deal) },
    };
  }

  run<T>(handle: (tx: AuctionTransaction) => Promise<T>) {
    return this.unit.run((m) => handle(this.bind(m)));
  }

  async execute<T extends object>(
    action: AuctionAction,
    handle: (tx: AuctionTransaction) => Promise<T>,
  ) {
    const stop = action.operation === "PLACE_BID" ? metrics.bid.startTimer() : undefined;

    try {
      const { claim, status } = commandKey(action);

      return await this.unit.run(async (m) => {
        await lockMembership(
          m,
          action.actorId,
          action.orgId,
          action.operation === "PLACE_BID" ? ["OWNER", "TRADER"] : ["OWNER", "MANAGER"],
        );

        return this.receipts.execute(
          m,
          claim,
          async () => ({ status, body: await handle(this.bind(m)) }),
          (error) => this.encodeRefusal?.(error, action.requestId),
        );
      });
    } catch (error) {
      if (error instanceof HoldInvariantError) {
        log.error({
          operation: action.operation,
          code: error.code,
          auctionId: action.auctionId,
          requestId: action.requestId ?? current.getStore()?.requestId ?? randomUUID(),
        });
      }

      throw error;
    } finally {
      stop?.();
    }
  }
}
