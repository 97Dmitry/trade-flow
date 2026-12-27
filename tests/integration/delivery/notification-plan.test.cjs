require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

exports.checkNotificationPlan = async (db, auctionId) => {
  const path = resolve(__dirname, "../../../libs/backend/notifications/test/explain.sql");
  const sql = readFileSync(path, "utf8").replace(
    /^EXPLAIN \(FORMAT JSON\)/m,
    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)",
  );
  const runner = db.createQueryRunner();

  try {
    // ANALYZE исполняет оба INSERT. Повтор SOLD должен встретить один уже записанный LOST.
    await runner.startTransaction();
    const [sold] = await runner.query(
      `
        SELECT event_id
        FROM outbox
        WHERE stream = 'auction'
          AND aggregate_id = $1
          AND payload ->> 'reason' = 'SOLD'
      `,
      [auctionId],
    );

    assert.ok(sold);
    const [row] = await runner.query(sql, [null, sold.event_id, "LOST", auctionId]);
    const [{ Plan: plan }] = row["QUERY PLAN"];

    assert.equal(plan["Relation Name"], "outbox");
    assert.equal(plan["Actual Loops"], 1);
    assert.ok(plan["Shared Hit Blocks"] + plan["Shared Read Blocks"] > 0);
    const insert = plan.Plans.find((p) => p["Relation Name"] === "notifications");

    assert.equal(insert["Conflicting Tuples"], 1);
    assert.equal(insert["Tuples Inserted"], 0);
    console.log("BID-03: EXPLAIN ANALYZE LOST, повтор без дубликата", {
      hits: plan["Shared Hit Blocks"],
      reads: plan["Shared Read Blocks"],
    });
  } finally {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    await runner.release();
  }
};
