import { isDeepStrictEqual } from "node:util";
import { v5 } from "uuid";
import {
  routing,
  validateEvent,
  type EventType,
  type IntegrationEvent,
  type Snapshot,
} from "@tradeflow/contracts/events";
import type { Client } from "pg";

// Публичная константа пространства имён. Менять её между импортами нельзя.
const namespace = "0ca392b5-34df-51d9-987f-b0af05a7fe86";
type Lot = {
  id: string;
  version: number;
  status: Snapshot["status"];
  seller_org_id: string;
  seller: string;
  city: string;
  category: string;
  title: string;
  description: string;
  start_minor: string;
  bid_count: number;
  starts_at: Date;
  published_at: Date;
  initial_ends_at: Date;
  ends_at: Date;
  leading_bid_id: string | null;
  settled_at: Date | null;
};
type Bid = {
  id: string;
  auction_id: string;
  bidder_org_id: string;
  ordinal: number;
  amount_minor: string;
  accepted_at: Date;
  previous_ends_at: Date;
  new_ends_at: Date;
};
type Transition = {
  aggregate_id: string;
  version: string;
  occurred_at: Date;
  payload: {
    reason: string;
    bidCount: number;
    endsAt: string;
    amountMinor: string;
    status: Snapshot["status"];
  };
};
type Deal = {
  id: string;
  auction_id: string;
  winning_bid_id: string;
  seller_org_id: string;
  buyer_org_id: string;
  amount_minor: string;
  settled_at: Date;
};
export interface ArchivePart {
  lots: { id: string; version: string; status: string }[];
  events: IntegrationEvent[];
  baseline: {
    auctionId: string;
    version: string;
    unavailable: string[];
    snapshot: Snapshot;
    bids: {
      bidId: string;
      ordinal: number;
      bidderOrgId: string;
      amountMinor: string;
      acceptedAt: string;
      previousEndsAt: string | null;
      endsAt: string;
    }[];
    deals: {
      dealId: string;
      winningBidId: string;
      sellerOrgId: string;
      buyerOrgId: string;
      amountMinor: string;
      settledAt: string;
    }[];
  }[];
  pending: string[];
}

export async function readPage(
  db: Client,
  cursor: string | null,
  size: number,
  selected?: string[],
  reconstructed?: Set<string>,
): Promise<ArchivePart> {
  const { rows: lots } = await db.query<Lot>(
    `
      SELECT
        a.id,
        a.version,
        a.status,
        a.seller_org_id,
        o.name seller,
        a.city,
        c.code category,
        a.title,
        a.description,
        a.start_minor,
        a.bid_count,
        a.starts_at,
        a.published_at,
        a.initial_ends_at,
        a.ends_at,
        a.leading_bid_id,
        a.settled_at
      FROM auctions a
      JOIN organizations o ON o.id = a.seller_org_id
      JOIN categories c ON c.id = a.category_id
      WHERE a.published_at IS NOT NULL
        AND ($3::uuid[] IS NULL OR a.id = ANY ($3))
        AND (
          $1::uuid IS NULL
          OR a.id > $1
        )
      ORDER BY a.id
      LIMIT $2
    `,
    [cursor, size, selected],
  );
  const ids = [lots.map((l) => l.id)];
  const events: IntegrationEvent[] = [];
  const part: ArchivePart = { lots: [], events, baseline: [], pending: [] };
  if (!lots.length) return part;

  const { rows: transitions } = await db.query<Transition>(
    `
      SELECT aggregate_id, version::text, occurred_at, payload
      FROM outbox
      WHERE stream = 'auction'
        AND aggregate_id = ANY ($1)
      ORDER BY aggregate_id, outbox.version
    `,
    ids,
  );
  const { rows: bids } = await db.query<Bid>(
    `
      SELECT
        id,
        auction_id,
        bidder_org_id,
        ordinal,
        amount_minor,
        accepted_at,
        previous_ends_at,
        new_ends_at
      FROM bids
      WHERE auction_id = ANY ($1)
      ORDER BY auction_id, ordinal
    `,
    ids,
  );
  const { rows: deals } = await db.query<Deal>(
    `
      SELECT
        id,
        auction_id,
        winning_bid_id,
        seller_org_id,
        buyer_org_id,
        amount_minor,
        settled_at
      FROM deals
      WHERE auction_id = ANY ($1)
    `,
    ids,
  );
  const { rows: journal } = await db.query(
    `
      SELECT
        e.payload, d.status, e.event_id, e.event_type, e.schema_version,
        e.occurred_at, e.aggregate_id, e.aggregate_version::text, e.stream,
        e.partition_key, e.business_ref, e.stream_seq::text,
        (row_number() OVER (PARTITION BY e.stream, e.partition_key ORDER BY e.aggregate_version))::text AS seq,
        count(*) OVER (PARTITION BY e.stream, e.partition_key) = s.last_seq AS complete
      FROM integration_events e
      LEFT JOIN event_sequences s USING (stream, partition_key)
      LEFT JOIN event_deliveries d ON d.event_id = e.event_id
        AND d.destination = 'kafka'
      WHERE e.aggregate_id = ANY ($1)
        AND e.stream <> 'notifications'
      ORDER BY e.event_id
    `,
    ids,
  );
  const recorded = new Map<string, IntegrationEvent>();
  const key = (event: IntegrationEvent) => `${event.eventType}:${routing(event).businessRef}`;

  for (const row of journal) {
    const event = validateEvent(row.payload);
    const route = routing(event);
    if (
      !row.complete ||
      row.seq !== row.stream_seq ||
      row.event_id !== event.eventId ||
      row.event_type !== event.eventType ||
      row.schema_version !== event.schemaVersion ||
      row.aggregate_id !== event.auctionId ||
      row.aggregate_version !== event.aggregateVersion ||
      row.occurred_at.toISOString() !== event.occurredAt ||
      row.partition_key !== route.partitionKey ||
      row.stream !== route.stream ||
      row.business_ref !== route.businessRef ||
      recorded.has(key(event))
    )
      throw Error("JOURNAL_DISAGREEMENT");
    if (!row.status) throw Error("MISSING_DELIVERY");
    if (row.status !== "published") part.pending.push(event.eventId);
    recorded.set(key(event), event);
  }

  for (const lot of lots) {
    const history = transitions.filter((t) => t.aggregate_id === lot.id);
    const offers = bids.filter((b) => b.auction_id === lot.id);
    const last = offers.at(-1);
    const sale = deals.find((d) => d.auction_id === lot.id);

    part.lots.push({ id: lot.id, version: String(lot.version), status: lot.status });
    const state = (status: Snapshot["status"], bid?: Bid): Snapshot => ({
      sellerOrgId: lot.seller_org_id,
      categoryCode: lot.category,
      city: lot.city,
      startsAt: lot.starts_at.toISOString(),
      endsAt: (bid?.new_ends_at ?? lot.initial_ends_at).toISOString(),
      status,
      startMinor: lot.start_minor,
      currentMinor: bid?.amount_minor ?? null,
      bidCount: bid?.ordinal ?? 0,
    });
    if (
      offers.length !== lot.bid_count ||
      (last?.id ?? null) !== lot.leading_bid_id ||
      state(lot.status, last).endsAt !== lot.ends_at.toISOString() ||
      (lot.status === "SOLD") !== !!sale ||
      (sale &&
        (sale.winning_bid_id !== last?.id ||
          sale.amount_minor !== last.amount_minor ||
          sale.seller_org_id !== lot.seller_org_id ||
          sale.buyer_org_id !== last.bidder_org_id ||
          sale.settled_at.getTime() !== lot.settled_at?.getTime()))
    )
      throw Error("INVALID_TRADE_HISTORY");

    const expected = 1 + offers.length + Number(lot.status !== "PUBLISHED");

    if (
      history.length !== expected ||
      history.some((h, i) => Number(h.version) !== lot.version - expected + 1 + i)
    ) {
      // Нельзя вывести из текущей строки прежнюю версию или дату отмены.
      part.baseline.push({
        auctionId: lot.id,
        version: String(lot.version),
        unavailable: [
          "transitionHistory",
          ...(offers.some((row) => !row.previous_ends_at) ? ["extensionHistory"] : []),
        ],
        snapshot: state(lot.status, last),
        bids: offers.map((row) => ({
          bidId: row.id,
          ordinal: row.ordinal,
          bidderOrgId: row.bidder_org_id,
          amountMinor: row.amount_minor,
          acceptedAt: row.accepted_at.toISOString(),
          previousEndsAt: row.previous_ends_at?.toISOString() ?? null,
          endsAt: row.new_ends_at.toISOString(),
        })),
        deals: sale
          ? [
              {
                dealId: sale.id,
                winningBidId: sale.winning_bid_id,
                sellerOrgId: sale.seller_org_id,
                buyerOrgId: sale.buyer_org_id,
                amountMinor: sale.amount_minor,
                settledAt: sale.settled_at.toISOString(),
              },
            ]
          : [],
      });

      for (const [k, e] of recorded)
        if (
          e.auctionId === lot.id &&
          (e.eventType !== "AuctionSearchDocumentChanged" ||
            e.aggregateVersion === String(lot.version))
        ) {
          events.push(e);
          recorded.delete(k);
        }

      continue;
    }

    for (const [i, t] of history.entries()) {
      const occurredAt = t.occurred_at.toISOString();
      const reason = i === 0 ? "PUBLISHED" : i <= offers.length ? "BID_ACCEPTED" : lot.status;
      const bid = i === 0 ? undefined : offers[Math.min(i, offers.length) - 1];
      const snapshot = state(i <= offers.length ? "PUBLISHED" : lot.status, bid);
      if (
        t.payload.reason !== reason ||
        t.payload.status !== snapshot.status ||
        t.payload.bidCount !== snapshot.bidCount ||
        t.payload.endsAt !== snapshot.endsAt ||
        t.payload.amountMinor !== (snapshot.currentMinor ?? snapshot.startMinor)
      )
        throw Error("OUTBOX_DISAGREEMENT");

      function add(eventType: EventType, data: unknown) {
        const draft = validateEvent({
          eventId: namespace,
          schemaVersion: 1,
          eventType,
          auctionId: lot.id,
          aggregateVersion: t.version,
          occurredAt,
          data,
        });
        const k = key(draft);
        const found = recorded.get(k);
        const event = { ...draft, eventId: found?.eventId ?? v5(k, namespace) };
        if (!found && eventType !== "AuctionSearchDocumentChanged")
          reconstructed?.add(event.eventId);
        if (found && !isDeepStrictEqual(event, found)) throw Error("FACT_CONFLICT");
        recorded.delete(k);
        events.push(found ?? event);
      }

      if (reason === "PUBLISHED") {
        if (occurredAt !== lot.published_at.toISOString()) throw Error("PUBLICATION_MISMATCH");
        add("AuctionPublished", { snapshot });
      } else if (reason === "BID_ACCEPTED" && bid) {
        if (
          bid.ordinal !== i ||
          bid.previous_ends_at.getTime() !==
            (offers[i - 2]?.new_ends_at ?? lot.initial_ends_at).getTime()
        )
          throw Error("INVALID_EXTENSION");
        add("BidAccepted", {
          snapshot,
          bidId: bid.id,
          bidderOrgId: bid.bidder_org_id,
          ordinal: bid.ordinal,
          amountMinor: bid.amount_minor,
          acceptedAt: bid.accepted_at.toISOString(),
          previousEndsAt: bid.previous_ends_at.toISOString(),
        });
      } else if (reason === "CANCELLED") add("AuctionCancelled", { snapshot });
      else {
        if (occurredAt !== lot.settled_at?.toISOString()) throw Error("CLOSE_MISMATCH");
        add("AuctionClosed", { snapshot, closedAt: occurredAt, winningBidId: lot.leading_bid_id });
        if (sale)
          add("DealSettled", {
            dealId: sale.id,
            winningBidId: sale.winning_bid_id,
            sellerOrgId: sale.seller_org_id,
            buyerOrgId: sale.buyer_org_id,
            amountMinor: sale.amount_minor,
            settledAt: sale.settled_at.toISOString(),
          });
      }

      // Для индекса нужен один документ, включая tombstone, на границе снимка.
      if (Number(t.version) === lot.version)
        add(
          "AuctionSearchDocumentChanged",
          lot.status === "PUBLISHED"
            ? {
                visible: true,
                document: {
                  title: lot.title,
                  description: lot.description,
                  city: lot.city,
                  categoryCode: lot.category,
                  sellerName: lot.seller,
                  publishedAt: lot.published_at.toISOString(),
                  startsAt: snapshot.startsAt,
                  endsAt: snapshot.endsAt,
                  status: lot.status,
                  startMinor: lot.start_minor,
                  currentMinor: snapshot.currentMinor,
                  bidCount: lot.bid_count,
                },
              }
            : { visible: false },
        );
    }
  }

  if ([...recorded.values()].some((e) => e.eventType !== "AuctionSearchDocumentChanged"))
    throw Error("UNEXPECTED_FACT");

  return part;
}
