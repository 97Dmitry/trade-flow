const { fixture } = require("../support/auction-fixture.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { api } = require("../support/apps.cjs");

const { reconcile } = api("@tradeflow/ledger");
const { replay, changedLeader } = require("../support/bid-proof.cjs");

let stage = "подготовка";

async function main() {
  const f = await fixture();

  try {
    const bidders = [await f.account("Участник А"), await f.account("Участник Б")];
    const keys = bidders.map(() => randomUUID());
    // Поиск просроченного лота использует время PostgreSQL, решение — часы фикстуры.
    const { now } = await f.one("SELECT clock_timestamp() AS now");

    f.clock(+now - 180000);
    const id = await f.lot();
    const commands = bidders.map((actor, i) => () => f.bid(actor, id, "10000000", keys[i]));

    stage = "равные ставки";
    const results = await f.unit.race(...commands);
    const initial = await f.inspect(id);
    const winner = bidders.findIndex((actor) => actor.orgId === initial.leader);

    assert.ok(winner >= 0);
    const loser = 1 - winner;

    assert.equal(results[winner].status, 201);
    assert.equal(results[loser].body.code, "BID_TOO_LOW");
    assert.deepEqual(
      [initial.bid_count, initial.version, initial.active, initial.holds],
      [1, 3, 1, 1],
    );
    const receipts = await f.one(
      `
        SELECT
          count(*)::int total,
          count(*) FILTER (WHERE http_status = 201)::int accepted,
          count(*) FILTER (
            WHERE http_status = 409
              AND result_json ->> 'code' = 'BID_TOO_LOW'
          )::int refused
        FROM idempotency_keys
        WHERE operation = 'PLACE_BID'
          AND key = ANY ($1)
      `,
      [keys],
    );

    assert.deepEqual(receipts, { total: 2, accepted: 1, refused: 1 });
    console.log(`Равные ставки: принято ${receipts.accepted}, отклонено ${receipts.refused}`);

    stage = "повтор ключа";
    const repeated = await replay(f, commands[winner], results[winner]);
    const same = await f.inspect(id);

    assert.equal(repeated.body.version, same.version);
    console.log(`Повтор: версия ${same.version}, ставок ${same.bid_count}, HOLD ${same.holds}`);

    stage = "смена лидера";
    const key = randomUUID();
    const next = bidders[loser];
    const accepted = await f.bid(next, id, "10500000", key);

    assert.equal(accepted.status, 201);
    const { state, effects } = await changedLeader(f, id, bidders[winner], next, key, accepted);

    console.log(
      `Смена лидера: версия ${state.version}, RELEASE ${effects.releases}, HOLD ${state.holds}`,
    );

    stage = "двойное закрытие";
    const { ends_at } = await f.one("SELECT ends_at FROM auctions WHERE id = $1", [id]);

    f.clock(+ends_at);
    const closed = await f.unit.race(f.closeNext, f.closeNext);

    assert.deepEqual(closed.sort(), [false, true]);
    const final = await f.inspect(id);

    assert.deepEqual(
      [final.status, final.version, final.deals, final.settlements, final.active],
      ["SOLD", 5, 1, 1, 0],
    );
    const deal = await f.one("SELECT buyer_org_id, amount_minor FROM deals WHERE auction_id = $1", [
      id,
    ]);

    assert.equal(deal.buyer_org_id, next.orgId);
    assert.equal(deal.amount_minor, "10500000");
    assert.equal((await f.wallet(f.seller)).available_minor, deal.amount_minor);
    console.log(
      `Закрытие: попыток ${closed.length}, сделок ${final.deals}, SETTLE ${final.settlements}, цена ${deal.amount_minor} коп.`,
    );
    stage = "сверка";
    const report = await reconcile();
    const errors = Object.values(report.discrepancies).reduce((sum, n) => sum + n, 0);

    console.log(
      `Сверка: кошельков ${report.wallets}, лотов ${report.auctions}, расхождений ${errors}`,
    );
    assert.equal(errors, 0);
    assert.equal(report.ok, true);
    console.log("TF-CHECK tests/demo/demo-proof.cjs#main");
  } finally {
    await f.end();
  }
}

main().catch(() => {
  console.error(`Демонстрация не прошла: ${stage}`);
  process.exitCode = 1;
});
