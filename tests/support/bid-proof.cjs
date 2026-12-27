const assert = require("node:assert/strict");

// Изолированный раннер запускает сценарии последовательно, без издателя и фоновых задач.
// Читаем и побочные записи без привязки к лоту: например, события по кошелькам.
async function snapshot(f) {
  const state = {};

  for (const table of [
    "auctions",
    "auction_participants",
    "bids",
    "holds",
    "wallets",
    "ledger_accounts",
    "journal_transactions",
    "journal_entries",
    "deals",
    "audit_log",
    "outbox",
    "integration_events",
    "event_deliveries",
    "event_sequences",
    "notifications",
    "idempotency_keys",
  ]) {
    state[table] = await f.rows(`SELECT * FROM ${table} ORDER BY 1, 2`);
  }

  return state;
}

async function replay(f, submit, accepted) {
  assert.equal(accepted.status, 201);
  assert.equal(accepted.replayed, false);
  const before = await snapshot(f);
  const result = await submit();

  assert.deepEqual(result, { ...accepted, replayed: true });
  assert.deepEqual(await snapshot(f), before);

  return result;
}

async function changedLeader(f, id, first, next, key, accepted) {
  const state = await f.inspect(id);

  assert.equal(state.leader, next.orgId);
  assert.deepEqual([state.version, state.bid_count, state.holds, state.active], [4, 2, 2, 1]);
  assert.deepEqual(await f.wallet(first), { available_minor: "15000000", held_minor: "0" });
  assert.deepEqual(await f.wallet(next), { available_minor: "4500000", held_minor: "10500000" });
  const effects = await f.one(
    `
      SELECT
        (
          SELECT count(*)::int
          FROM journal_transactions
          WHERE auction_id = $1
            AND kind = 'RELEASE'
        ) releases,
        (
          SELECT count(*)::int
          FROM audit_log
          WHERE entity_id = $1
            AND action = 'BID_ACCEPTED'
        ) audits,
        (
          SELECT count(*)::int
          FROM outbox
          WHERE aggregate_id = $1
            AND stream = 'auction'
            AND version = 4
        ) events,
        (
          SELECT count(*)::int
          FROM notifications
          WHERE resource_id = $1
            AND kind = 'OUTBID'
            AND org_id = $2
        ) notices
    `,
    [id, first.orgId],
  );

  assert.deepEqual(effects, { releases: 1, audits: 2, events: 1, notices: 1 });
  const receipt = await f.one(
    `
      SELECT http_status, result_json
      FROM idempotency_keys
      WHERE operation = 'PLACE_BID'
        AND key = $1
        AND org_id = $2
        AND actor_id = $3
    `,
    [key, next.orgId, next.actorId],
  );

  assert.equal(receipt.http_status, 201);
  assert.deepEqual(receipt.result_json, accepted.body);
  const bid = await f.one(
    `
      SELECT id
      FROM bids
      WHERE auction_id = $1
        AND ordinal = 2
    `,
    [id],
  );

  assert.equal(bid.id, receipt.result_json.bidId);

  return { state, effects };
}

module.exports = { snapshot, replay, changedLeader };
