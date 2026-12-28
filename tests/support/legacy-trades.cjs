require("./database.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const { mkdtempSync, copyFileSync, readdirSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { cli } = require("./apps.cjs");

const { migrate } = cli("@tradeflow/platform/cli");
const { fixture } = require("./auction-fixture.cjs");

async function through(version) {
  const previous = mkdtempSync(join(tmpdir(), "tf-legacy-"));

  try {
    const names = readdirSync("db/migrations").filter(
      (name) => /^\d{4}_/.test(name) && Number(name.slice(0, 4)) <= version,
    );

    assert.equal(names.length, version);
    for (const name of names) copyFileSync(join("db/migrations", name), join(previous, name));
    await migrate(previous);
  } finally {
    rmSync(previous, { recursive: true, force: true });
  }
}

async function legacyTrades() {
  await through(13);

  // Отдельный процесс с реальной схемой 0013 и теми же обработчиками.
  // V2 не имела порта integration; прочие операции, включая Redis outbox, неизменны.
  const {
    PgAuctionTransactions,
  } = require("../../libs/backend/auction/dist/infrastructure/persistence/pg-auction-transaction.js");
  const prototype = PgAuctionTransactions.prototype;
  const bind = prototype.bind;

  prototype.bind = function (m) {
    return { ...bind.call(this, m), integration: { append: async () => {} } };
  };

  const f = await fixture();

  try {
    assert.equal((await f.one("SELECT to_regclass('integration_events') present")).present, null);
    const start = Date.now() - 600000;

    f.clock(start);
    const sold = await f.lot();

    await f.lot();
    assert.equal((await f.cancel(await f.lot())).status, 200);
    f.clock(start + 112000);
    assert.equal((await f.bid(await f.account("Первый покупатель"), sold)).status, 201);
    f.clock(start + 143000);
    assert.ok(await f.closeNext());
    assert.ok(await f.closeNext());
    f.clock(start + 200000);
    const open = await f.lot();

    assert.equal((await f.bid(await f.account("Второй покупатель"), open)).status, 201);
    assert.equal((await f.inspect(open)).active, 1);
    assert.equal((await f.inspect(sold)).deals, 1);
    await f.verify();

    // Мигратор использует собственный DataSource, как штатный CLI.
    execFileSync(process.execPath, [__filename, "--through-17"], { stdio: "inherit" });
    const point = (offset) =>
      JSON.stringify([
        { topic: "tradeflow.auctions.v1", id: "original", partition: 0, first: "0", offset },
      ]);

    await f.rows(
      `
        INSERT INTO projection_runs (
          consumer, generation, group_name, state, start_vector, end_vector, manifest_hash, verified_at
        )
        VALUES
          ('analytics', 'g0001', 'tf.local.analytics.g0001', 'active', $1, $2, repeat('a', 64), now()),
          ('analytics', 'g0002', 'tf.local.analytics.g0002', 'building', $1, NULL, repeat('b', 64), NULL)
      `,
      [point("10"), point("9007199254740993")],
    );
  } finally {
    prototype.bind = bind;
    await f.end();
  }
}

(process.argv[2] === "--through-17" ? through(17) : legacyTrades()).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
