const { test } = require("node:test");
const assert = require("node:assert/strict");
const fc = require("fast-check");
const { Posting } = require("../dist/domain/posting");

const reservation = { auctionId: "lot", bidId: "bid", orgId: "buyer", amountMinor: "12345" };
const payment = {
  auctionId: "lot",
  buyerOrgId: "buyer",
  sellerOrgId: "seller",
  amountMinor: "12345",
};

test("FIN-01: вид операции определяет счета и ключ проводки", () => {
  const issue = Posting.issue("buyer", "round", "12345");

  assert.equal(issue.businessRef, "round:buyer");
  assert.equal(issue.auctionId, null);
  assert.deepEqual(issue.entries, [
    { type: "ISSUANCE", ownerId: null, amount: -12345n },
    { type: "AVAILABLE", ownerId: "buyer", amount: 12345n },
  ]);
  const hold = Posting.hold(reservation);

  assert.equal(hold.businessRef, "bid");
  assert.deepEqual(hold.entries, [
    { type: "AVAILABLE", ownerId: "buyer", amount: -12345n },
    { type: "HELD", ownerId: "buyer", amount: 12345n },
  ]);
  const settle = Posting.settle({ ...payment, businessRef: "untrusted" });

  assert.equal(settle.businessRef, "lot");
  assert.deepEqual(settle.entries, [
    { type: "HELD", ownerId: "buyer", amount: -12345n },
    { type: "AVAILABLE", ownerId: "seller", amount: 12345n },
  ]);
  assert(Object.isFrozen(settle.entries));
  assert(Object.isFrozen(settle.entries[1]));
  assert.throws(() => Posting.settle({ ...payment, buyerOrgId: "seller" }));
  for (const amountMinor of ["-1", "1.0", "01", "0", 1, "9223372036854775808"])
    assert.throws(() => Posting.hold({ ...reservation, amountMinor }));
  assert.equal(
    Posting.issue("buyer", "large", "9007199254740993").entries[1].amount,
    9007199254740993n,
  );
});

test("FIN-01 FIN-02: двойная запись сохраняет сумму, освобождение полностью возвращает резерв", () => {
  fc.assert(
    fc.property(fc.bigInt({ min: 1n, max: 100000000000000n }), (amount) => {
      const amountMinor = String(amount);
      const hold = Posting.hold({ ...reservation, amountMinor });
      const release = Posting.release({ ...reservation, amountMinor });
      const settle = Posting.settle({ ...payment, amountMinor });

      for (const posting of [Posting.issue("buyer", "round", amountMinor), hold, release, settle]) {
        assert.equal(posting.entries.length, 2);
        assert.equal(posting.entries[0].amount, -amount);
        assert.equal(posting.entries[1].amount, amount);
      }

      assert.equal(release.businessRef, hold.businessRef);
      for (const entry of hold.entries)
        assert.deepEqual(
          release.entries.find((e) => e.type === entry.type),
          { ...entry, amount: -entry.amount },
        );
      assert.deepEqual(settle.entries[0], release.entries[0]);
    }),
    { seed: 429, numRuns: 1000 },
  );
});
