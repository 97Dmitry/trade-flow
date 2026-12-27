require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { api } = require("../../support/apps.cjs");

const { OutboxService } = api("@tradeflow/platform");

exports.checkLeases = async (app) => {
  const service = app.get(OutboxService);
  const all = (await Promise.all([service.claim(), service.claim()])).flat();

  assert(all.length > 0);
  assert.equal(new Set(all.map((e) => e.event_id)).size, all.length);

  for (const e of all) {
    assert.equal(await service.complete(e.event_id, randomUUID(), true), false);
    assert.equal(await service.complete(e.event_id, randomUUID(), false), false);
    assert.equal(await service.complete(e.event_id, e.lease_token, false), true);
  }
};
