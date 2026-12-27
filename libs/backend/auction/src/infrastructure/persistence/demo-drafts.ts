import { randomUUID } from "node:crypto";
import type { EntityManager } from "typeorm";
import { AuctionAggregate, Price } from "../../domain";
import { PgAuctionRepository } from "./pg-auction.repository";

function requireTransaction(m: EntityManager) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Demo transaction required");
}

export async function lockDemoSeed(m: EntityManager) {
  requireTransaction(m);
  await m.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["round:seed"]);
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
