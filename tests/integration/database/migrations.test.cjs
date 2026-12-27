require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { api } = require("../../support/apps.cjs");

const { AppDataSource: db } = api("./dist/bootstrap/database.js");

const directory = resolve(__dirname, "../../../db/migrations");
const tables = [
  "users",
  "organizations",
  "memberships",
  "categories",
  "wallets",
  "ledger_accounts",
  "auctions",
  "bids",
  "auction_participants",
  "holds",
  "journal_transactions",
  "journal_entries",
  "deals",
];

// Берём фактические данные завершённых торгов из BID-03, воспроизводим предыдущую
// схему в отдельном пространстве имён и целиком откатываем проверку после сравнения.
async function upgrade(runner) {
  const query = (sql) => runner.query(sql);

  await query("CREATE SCHEMA previous");
  await query("SET LOCAL search_path TO previous");
  const files = readdirSync(directory)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  for (const name of files.filter((name) => name < "0013_")) {
    await query(readFileSync(resolve(directory, name), "utf8"));
  }

  for (const table of tables) {
    if (table === "categories") {
      // UUID справочника создаются заново в 0002.
      await query(
        `
          UPDATE categories c
          SET id = p.id
          FROM public.categories p
          WHERE p.code = c.code
        `,
      );
      continue;
    }

    const data = table === "auctions" ? "to_jsonb(p)-'leading_bid_id'" : "to_jsonb(p)";

    await query(
      `
        INSERT INTO ${table}
        SELECT (jsonb_populate_record(null::${table}, ${data})).*
        FROM public.${table} p
      `,
    );
  }

  await query(
    `
      UPDATE auctions a
      SET leading_bid_id = p.leading_bid_id
      FROM public.auctions p
      WHERE p.id = a.id
    `,
  );
  await query("SET CONSTRAINTS ALL IMMEDIATE");
  await query("SET CONSTRAINTS ALL DEFERRED");

  for (const name of files.filter((name) => name >= "0013_")) {
    await query(readFileSync(resolve(directory, name), "utf8"));
  }

  for (const table of tables) {
    assert.deepEqual(
      await query(`
        (
          TABLE ${table}
          EXCEPT ALL
          TABLE public.${table}
        )

        UNION ALL

        (
          TABLE public.${table}
          EXCEPT ALL
          TABLE ${table}
        )
      `),
      [],
      table,
    );
  }

  assert.deepEqual(
    await query(`
      SELECT conname
      FROM pg_constraint
      WHERE contype = 'f'
        AND connamespace = current_schema()::regnamespace
        AND confdeltype IN ('c', 'n')
    `),
    [],
  );
  console.log("Обновление 0012 → текущая схема: торговая история и суммы совпали");
}

async function constraints(runner) {
  const [{ id }] = await runner.query(
    `
      SELECT id
      FROM auctions
      WHERE status = 'SOLD'
      ORDER BY id
      LIMIT 1
    `,
  );
  const invalid = [
    [
      `
        UPDATE auctions
        SET hard_ends_at = initial_ends_at + interval '601 seconds'
        WHERE id = $1
      `,
      "23514",
      "auction_schedule",
    ],
    [
      `
        UPDATE auctions
        SET ends_at = initial_ends_at - interval '1 ms'
        WHERE id = $1
      `,
      "23514",
      "auction_schedule",
    ],
    [
      "UPDATE auctions SET step_minor = 100000000000001 WHERE id = $1",
      "23514",
      "auction_price_limit",
    ],
    ["UPDATE auctions SET status = 'UNSOLD' WHERE id = $1", "23514", "auction_outcome"],
    [
      "UPDATE holds SET amount_minor = amount_minor + 1 WHERE auction_id = $1",
      "23503",
      "hold_bid_terms",
    ],
    [
      `
        UPDATE holds
        SET
          wallet_id = (
            SELECT w.id
            FROM wallets w
            JOIN auctions a ON w.org_id = a.seller_org_id
            WHERE a.id = $1
          )
        WHERE auction_id = $1
      `,
      "23503",
      "hold_wallet_owner",
    ],
    [
      "UPDATE deals SET amount_minor = amount_minor - 1 WHERE auction_id = $1",
      "23503",
      "deal_bid_terms",
    ],
    [
      "UPDATE deals SET seller_org_id = buyer_org_id WHERE auction_id = $1",
      "23514",
      "different_parties",
    ],
    [
      `
        UPDATE deals
        SET settled_at = settled_at + interval '1 second'
        WHERE auction_id = $1
      `,
      "23514",
    ],
    [
      `
        UPDATE auctions
        SET settled_at = settled_at + interval '1 second'
        WHERE id = $1
      `,
      "23514",
    ],
    ["DELETE FROM deals WHERE auction_id = $1", "23514"],
    ["DELETE FROM auctions WHERE id = $1", "23001"], // restrict_violation
  ];

  for (const [sql, code, constraint] of invalid) {
    await runner.query("SAVEPOINT invalid_write");
    await assert.rejects(
      async () => {
        await runner.query(sql, [id]);
        await runner.query("SET CONSTRAINTS ALL IMMEDIATE");
      },
      (error) => {
        assert.equal(error.code, code, sql);
        if (constraint) assert.equal(error.constraint, constraint, sql);

        return true;
      },
      sql,
    );
    await runner.query("ROLLBACK TO invalid_write");
  }

  console.log(`Ограничения сроков, сумм и связей: отклонено ${invalid.length} нарушений`);
}

async function main() {
  await db.initialize();
  const runner = db.createQueryRunner();

  try {
    await runner.startTransaction();
    await upgrade(runner);
    await constraints(runner);
  } finally {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
    await db.destroy();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
