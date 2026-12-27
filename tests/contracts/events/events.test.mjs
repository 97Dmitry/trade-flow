import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateEvent, readEvent, routing } from "@tradeflow/contracts/events";

const json = (name) =>
  JSON.parse(readFileSync(`libs/contracts/events/v1/examples/${name}.json`, "utf8"));

test("EV-07: канонические суммы, версии, закрытый документ и совместимый читатель", () => {
  const bid = json("valid");
  const old = json("prior-version");

  assert.deepEqual(validateEvent(bid), bid);
  assert.deepEqual(readEvent(old), old);
  const future = structuredClone(old);

  future.data.snapshot.unit = "шт.";
  future.metadata = true;
  assert.deepEqual(readEvent(future), old);
  assert.throws(() => validateEvent(future));
  delete old.data.snapshot.currentMinor;
  assert.throws(() => readEvent(old));
  for (const value of [
    json("invalid"),
    { ...bid, schemaVersion: 2 },
    { ...bid, occurredAt: bid.occurredAt.replace("Z", "+00:00") },
    { ...bid, aggregateVersion: "9223372036854775808" },
    { ...bid, aggregateVersion: "01" },
    { ...bid, aggregateVersion: 4 },
  ])
    assert.throws(() => readEvent(value));

  for (const amount of ["010500000", 10500000, "100000000000001"]) {
    const invalid = structuredClone(bid);

    invalid.data.amountMinor = invalid.data.snapshot.currentMinor = amount;
    assert.throws(() => validateEvent(invalid));
  }

  const large = validateEvent({ ...bid, aggregateVersion: "9007199254740993" });

  assert.equal(large.aggregateVersion, "9007199254740993");
  assert.equal(routing(large).businessRef, bid.data.bidId);
  assert.equal(routing(large).partitionKey, bid.auctionId);
});
