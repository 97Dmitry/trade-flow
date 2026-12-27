import type { EntityManager } from "typeorm";
import { HoldInvariantError } from "@tradeflow/ledger";
import type { AuctionRepository } from "../../application/ports/auction-repository.port";
import {
  AuctionAggregate,
  type AcceptedBid,
  type Leader,
  type Settlement,
  Price,
} from "../../domain";
import { AuctionEntity } from "./entities/auction.orm-entity";
import type { BidEntity } from "./entities/bid.orm-entity";
import { auctionState, date, draftFields } from "./auction.mapper";
import { current, metrics } from "@tradeflow/platform";

export class PgAuctionRepository implements AuctionRepository {
  constructor(private readonly manager: EntityManager) {}

  async lock(id: string) {
    const locked = metrics.lock.startTimer();

    try {
      const [row] = await this.manager.query<AuctionEntity[]>(
        `
          SELECT *
          FROM auctions
          WHERE id = $1
          FOR UPDATE
        `,
        [id],
      );

      return row ? AuctionAggregate.restore(auctionState(row)) : null;
    } finally {
      const duration = locked(),
        scope = current.getStore();
      if (scope) scope.lockMs = Math.round(duration * 1e6) / 1000;
    }
  }

  async lockNextDue() {
    const [row] = await this.manager.query<AuctionEntity[]>(`
      SELECT *
      FROM auctions
      WHERE status = 'PUBLISHED'
        AND ends_at <= statement_timestamp()
        AND (
          next_retry_at IS NULL
          OR next_retry_at <= statement_timestamp()
        )
      ORDER BY ends_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `);

    return row ? AuctionAggregate.restore(auctionState(row)) : null;
  }

  async hasCategory(categoryId: string) {
    return (
      (await this.manager.query("SELECT 1 FROM categories WHERE id = $1", [categoryId])).length ===
      1
    );
  }

  async leader(auction: AuctionAggregate): Promise<Leader | null> {
    if (!auction.state.leadingBidId) return null;

    const [row] = await this.manager.query<BidEntity[]>(
      `
        SELECT id, bidder_org_id, amount_minor, ordinal
        FROM bids
        WHERE id = $1
          AND auction_id = $2
      `,
      [auction.state.leadingBidId, auction.id],
    );
    if (!row) throw new HoldInvariantError("missing leader");

    return {
      bidId: row.id,
      orgId: row.bidder_org_id,
      price: Price.parse(row.amount_minor),
      ordinal: row.ordinal,
    };
  }

  async save(auction: AuctionAggregate) {
    const a = auction.state;

    if (a.version === 1) {
      await this.manager.insert(AuctionEntity, {
        id: a.id,
        seller_org_id: a.sellerOrgId,
        creator_id: a.creatorId,
        version: a.version,
        status: a.status,
        bid_count: a.bidCount,
        ...draftFields(a),
      });

      return;
    }

    const fields: Partial<AuctionEntity> = { version: a.version, status: a.status };
    if (auction.event) fields.updated_at = new Date(auction.event.occurredAt);

    switch (a.status) {
      case "DRAFT":
        Object.assign(fields, draftFields(a));
        break;
      case "CANCELLED":
        fields.cancellation_reason = a.cancellationReason;
        break;
      case "PUBLISHED":
        fields.ends_at = date(a.endsAt);

        if (auction.event?.reason === "PUBLISHED") {
          fields.starts_at = date(a.startsAt);
          fields.published_at = date(a.publishedAt);
          fields.initial_ends_at = date(a.initialEndsAt);
          fields.hard_ends_at = date(a.hardEndsAt);
        } else {
          fields.leading_bid_id = a.leadingBidId;
          fields.bid_count = a.bidCount;
        }

        break;
      case "SOLD":
      case "UNSOLD":
        fields.settled_at = date(a.settledAt);
        fields.next_retry_at = null;
        fields.last_close_error = null;
    }

    const result = await this.manager.update(
      AuctionEntity,
      { id: a.id, version: a.version - 1 },
      fields,
    );
    if (result.affected !== 1) throw new Error("AuctionAggregate version changed under row lock");
  }

  async recordBid(result: AcceptedBid, actorId: string) {
    const { auction, accepted, acceptedAt, previousEndsAt, endsAt } = result;

    await this.manager.query(
      `
        INSERT INTO bids (
          id,
          auction_id,
          bidder_org_id,
          actor_id,
          amount_minor,
          ordinal,
          accepted_at,
          previous_ends_at,
          new_ends_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        accepted.bidId,
        auction.id,
        accepted.orgId,
        actorId,
        accepted.price.toString(),
        accepted.ordinal,
        date(acceptedAt),
        date(previousEndsAt),
        date(endsAt),
      ],
    );
    await this.manager.query(
      `
        INSERT INTO auction_participants (auction_id, org_id, alias_no)
        VALUES ($1, $2, $3)
        ON CONFLICT (auction_id, org_id) DO NOTHING
      `,
      [auction.id, accepted.orgId, accepted.ordinal],
    );
  }

  async recordDeal({ auction, winner, settledAt }: Settlement, transactionId: string) {
    if (!winner) throw new Error("FIN-04: missing winner");

    const rows = await this.manager.query<{ id: string; settled_at: Date; amount_minor: string }[]>(
      `
        INSERT INTO deals (
          auction_id,
          winning_bid_id,
          seller_org_id,
          buyer_org_id,
          amount_minor,
          journal_transaction_id,
          settled_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, settled_at, amount_minor
      `,
      [
        auction.id,
        winner.bidId,
        auction.state.sellerOrgId,
        winner.orgId,
        winner.price.toString(),
        transactionId,
        new Date(settledAt),
      ],
    );
    const [deal] = rows;
    if (
      rows.length !== 1 ||
      !deal ||
      deal.settled_at.getTime() !== settledAt ||
      deal.amount_minor !== winner.price.toString()
    )
      throw new Error("FIN-04: inconsistent deal");

    return {
      dealId: deal.id,
      settledAt: deal.settled_at.getTime(),
      amountMinor: deal.amount_minor,
    };
  }

  async retry(id: string, reason: string, delayMs: number) {
    await this.manager.query(
      `
        UPDATE auctions
        SET
          next_retry_at = clock_timestamp() + $3::integer * interval '1 millisecond',
          last_close_error = $2
        WHERE id = $1
          AND status = 'PUBLISHED'
          AND ends_at <= statement_timestamp()
      `,
      [id, reason, delayMs],
    );
  }
}
