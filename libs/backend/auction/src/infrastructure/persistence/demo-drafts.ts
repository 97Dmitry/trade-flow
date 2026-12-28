import { randomUUID } from "node:crypto";
import type { EntityManager } from "typeorm";
import { AuctionAggregate, minimum, Price } from "../../domain";
import { PgAuctionRepository } from "./pg-auction.repository";

function requireTransaction(m: EntityManager) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Demo transaction required");
}

export async function lockDemoSeed(m: EntityManager) {
  requireTransaction(m);
  await m.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["round:seed"]);
}

// Выбор цели не даёт права на ставку. Цена, время и резерв проверяются PlaceBidHandler.
export async function liveDemoLots(m: EntityManager, sellers: string[], offset = 0) {
  const rows = await m.query<
    {
      id: string;
      title: string;
      seller: string;
      leader: string | null;
      category: string;
      start: string;
      step: string;
      current: string | null;
    }[]
  >(
    `
      SELECT
        a.id,
        a.title,
        a.seller_org_id seller,
        b.bidder_org_id leader,
        c.code category,
        a.start_minor "start",
        a.step_minor step,
        b.amount_minor "current"
      FROM auctions a
      JOIN categories c ON c.id = a.category_id
      LEFT JOIN bids b ON b.id = a.leading_bid_id
      WHERE a.seller_org_id = ANY($1::uuid[])
        AND a.status = 'PUBLISHED'
        AND a.starts_at <= statement_timestamp()
        AND a.ends_at > statement_timestamp()
      ORDER BY (a.bid_count = 0) DESC, a.ends_at, a.id
      LIMIT 51 OFFSET $2
    `,
    [sellers, offset],
  );

  return {
    next: rows.length > 50 ? offset + 50 : 0,
    lots: rows.slice(0, 50).map(({ start, step, current, ...lot }) => {
      const min = minimum(
        Price.parse(start),
        Price.parse(step),
        current ? Price.parse(current) : undefined,
      );

      return { ...lot, step, minimum: min?.toString() ?? null };
    }),
  };
}

export async function findSeedDraft(m: EntityManager, creatorId: string) {
  requireTransaction(m);
  // Первый лот остаётся результатом seed и после публикации или закрытия.
  const [row] = await m.query<{ id: string }[]>(
    `
      SELECT id
      FROM auctions
      WHERE creator_id = $1
      ORDER BY created_at, id
      LIMIT 1
    `,
    [creatorId],
  );

  return row?.id ?? null;
}

export async function createDemoDraft(m: EntityManager, orgId: string, actorId: string) {
  requireTransaction(m);
  const [category] = await m.query<{ id: string }[]>(
    "SELECT id FROM categories WHERE code = 'equipment'",
  );
  if (!category) throw new Error("Missing demo category");

  const draft = AuctionAggregate.draft(randomUUID(), orgId, actorId, {
    title: "Партия серверов Dell PowerEdge R740, 8 шт.",
    description:
      "Восемь стоечных серверов с комплектами направляющих. Самовывоз со склада в Москве. Цена указана за всю партию.",
    city: "Москва",
    categoryId: category.id,
    quantity: 8,
    unit: "шт",
    start: Price.parse("10000000"),
    step: Price.parse("500000"),
    durationSeconds: 120,
  });

  await new PgAuctionRepository(m).save(draft);

  return draft.id;
}
