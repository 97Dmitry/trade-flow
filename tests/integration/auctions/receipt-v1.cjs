const assert = require("node:assert/strict");
const { api } = require("../../support/apps.cjs");

const { PgIdempotencyStore } = api("@tradeflow/platform");
const {
  commandKey,
} = require("../../../libs/backend/auction/dist/infrastructure/persistence/command-receipt.js");

// Изолированная проверка чтения готовой квитанции, без подключения к БД.
// v1: ["POST","/auctions/11111111-1111-4111-8111-111111111111/bids",{"amountMinor":"10500000"}]
async function checkBidReceiptV1() {
  const action = {
    operation: "PLACE_BID",
    auctionId: "11111111-1111-4111-8111-111111111111",
    actorId: "22222222-2222-4222-8222-222222222222",
    orgId: "33333333-3333-4333-8333-333333333333",
    key: "44444444-4444-4444-8444-444444444444",
    body: { amountMinor: "10500000" },
  };
  const saved = {
    fingerprint: "dc72c0a97b2a98f907046b646566698c7bd71cc786c9b812bc7276a3cae13320",
    http_status: 409,
    result_json: {
      code: "BID_TOO_LOW",
      message: "Ставка ниже минимума",
      details: { version: 7, nextMinAmountMinor: "11000000" },
      requestId: "55555555-5555-4555-8555-555555555555",
    },
  };
  const manager = {
    queryRunner: { isTransactionActive: true },
    async query(sql, params) {
      assert.deepEqual(params.slice(0, 4), [action.orgId, action.actorId, "PLACE_BID", action.key]);
      if (/^\s*INSERT\s+INTO\s+idempotency_keys\b/.test(sql)) return [];
      assert.match(sql, /^\s*SELECT\s+fingerprint\b/);

      return [saved];
    },
  };
  const store = new PgIdempotencyStore();

  const replay = (input) => {
    const { claim } = commandKey(input);

    assert.deepEqual(claim.policy, { required: true, retention: "permanent" });

    return store.execute(
      manager,
      claim,
      () => assert.fail("Повторная обработка ставки"),
      () => undefined,
    );
  };

  assert.deepEqual(await replay(action), { status: 409, body: saved.result_json, replayed: true });

  for (const change of [{ body: { amountMinor: "10500001" } }, { auctionId: action.orgId }]) {
    await assert.rejects(replay({ ...action, ...change }), { code: "IDEMPOTENCY_CONFLICT" });
  }
}

module.exports = checkBidReceiptV1;
if (require.main === module)
  require("node:test").test("D6: квитанция ставки v1", checkBidReceiptV1);
