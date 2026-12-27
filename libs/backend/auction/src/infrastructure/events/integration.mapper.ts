import { randomUUID } from "node:crypto";
import { appendIntegration, type IntegrationEvent, type Snapshot } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import type { RecordedDeal } from "../../application/ports/auction-repository.port";
import type { AuctionAggregate, Leader } from "../../domain";

const instant = (ms: number) => new Date(ms).toISOString();

export async function appendTransition(
  m: EntityManager,
  lot: AuctionAggregate,
  bid?: Leader,
  deal?: RecordedDeal,
) {
  const { state: a, event } = lot;
  if (
    !event ||
    a.status === "DRAFT" ||
    a.publishedAt === null ||
    a.startsAt === null ||
    !a.start ||
    !a.city ||
    !a.description ||
    !Number.isSafeInteger(a.version) ||
    (bid?.bidId ?? null) !== a.leadingBidId ||
    (a.status === "SOLD") !== !!deal
  )
    throw new Error("Incomplete auction transition");

  const [labels] = await m.query<{ code: string; name: string }[]>(
    `
      SELECT c.code, o.name
      FROM categories c
      CROSS JOIN organizations o
      WHERE c.id = $1
        AND o.id = $2
    `,
    [a.categoryId, a.sellerOrgId],
  );
  if (!labels) throw new Error("Missing auction labels");

  const snapshot: Snapshot = {
    sellerOrgId: a.sellerOrgId,
    categoryCode: labels.code,
    city: a.city,
    startsAt: instant(a.startsAt),
    endsAt: instant(event.endsAt),
    status: a.status,
    startMinor: a.start.toString(),
    currentMinor: bid?.price.toString() ?? null,
    bidCount: a.bidCount,
  };
  const occurredAt = instant(event.occurredAt);
  const envelope = () => ({
    eventId: randomUUID(),
    schemaVersion: 1 as const,
    auctionId: a.id,
    aggregateVersion: String(a.version),
    occurredAt,
  });
  const facts: IntegrationEvent[] = [];

  switch (event.reason) {
    case "PUBLISHED":
      facts.push({ ...envelope(), eventType: "AuctionPublished", data: { snapshot } });
      break;
    case "CANCELLED":
      facts.push({ ...envelope(), eventType: "AuctionCancelled", data: { snapshot } });
      break;
    case "BID_ACCEPTED":
      if (!bid) throw new Error("Missing accepted bid");
      facts.push({
        ...envelope(),
        eventType: "BidAccepted",
        data: {
          bidId: bid.bidId,
          bidderOrgId: bid.orgId,
          ordinal: bid.ordinal,
          amountMinor: bid.price.toString(),
          acceptedAt: occurredAt,
          previousEndsAt: instant(event.previousEndsAt),
          snapshot,
        },
      });
      break;
    case "SOLD":
    case "UNSOLD":
      facts.push({
        ...envelope(),
        eventType: "AuctionClosed",
        data: {
          snapshot,
          closedAt: occurredAt,
          winningBidId: a.leadingBidId,
        },
      });
      if (bid && deal)
        facts.push({
          ...envelope(),
          eventType: "DealSettled",
          data: {
            dealId: deal.dealId,
            winningBidId: bid.bidId,
            sellerOrgId: a.sellerOrgId,
            buyerOrgId: bid.orgId,
            amountMinor: deal.amountMinor,
            settledAt: instant(deal.settledAt),
          },
        });
  }

  // Явный белый список: приватный snapshot не является документом поиска.
  facts.push({
    ...envelope(),
    eventType: "AuctionSearchDocumentChanged",
    data:
      a.status !== "PUBLISHED"
        ? { visible: false }
        : {
            visible: true,
            document: {
              title: a.title,
              description: a.description,
              sellerName: labels.name,
              categoryCode: labels.code,
              city: a.city,
              publishedAt: instant(a.publishedAt),
              startsAt: snapshot.startsAt,
              endsAt: snapshot.endsAt,
              status: a.status,
              startMinor: snapshot.startMinor,
              currentMinor: snapshot.currentMinor,
              bidCount: a.bidCount,
            },
          },
  });
  await appendIntegration(m, facts);
}
