const { test } = require("node:test");
const assert = require("node:assert/strict");
const fc = require("fast-check");
const { AuctionAggregate, phaseAt, AuctionRejection, Price } = require("../dist/domain");

const terms = {
  title: "Партия серверов",
  description: "Двенадцать стоечных серверов",
  categoryId: "hardware",
  city: "Пермь",
  quantity: 12,
  unit: "шт",
  start: Price.parse("10000000"),
  step: Price.parse("500000"),
  durationSeconds: 120,
};
const draft = AuctionAggregate.draft("lot", "seller", "manager", terms);
const lot = draft.publish(1, 0);
const offer = (orgId, amountMinor = "10000000") => ({
  id: `bid-${orgId}`,
  orgId,
  price: Price.parse(amountMinor),
});

function reject(code, command) {
  assert.throws(command, (error) => error instanceof AuctionRejection && error.code === code);
}

test("F5: null очищает поле, остальные условия сохраняются", () => {
  const edited = draft.edit(1, { city: null, quantity: null });

  assert.equal(edited.state.city, null);
  assert.equal(edited.state.quantity, null);
  assert.equal(edited.state.description, terms.description);
  const cleared = edited.edit(2, { start: null, step: null, durationSeconds: null });

  assert.equal(cleared.state.start, null);
  assert.equal(cleared.state.step, null);
  assert.equal(cleared.state.durationSeconds, null);
  const scheduled = draft.edit(1, { startsAt: 500, city: "Омск" });
  const immediate = scheduled.edit(2, { startsAt: null });

  assert.equal(immediate.state.city, "Омск");
  assert.equal(immediate.publish(3, 100).state.startsAt, 100);
  reject("INVALID_FIELDS", () => draft.edit(1, { title: null }));
  reject("INVALID_TRANSITION", () => edited.publish(2, 0));
});

test("LOT-01: частичный черновик, проверка версии и неизменяемые условия после публикации", () => {
  const partial = AuctionAggregate.draft("id", "seller", "manager", { title: terms.title });

  reject("INVALID_TRANSITION", () => partial.publish(1, 0));
  const complete = partial.edit(1, {
    ...terms,
    version: 70,
    bidCount: 2,
    status: "SOLD",
    startsAt: 500,
  });

  assert.equal(complete.state.status, "DRAFT");
  assert.equal(complete.state.version, 2);
  assert.equal(complete.state.bidCount, 0);
  assert.equal(complete.event, null);
  reject("VERSION_CONFLICT", () => complete.publish(1, 0));
  reject("INVALID_SCHEDULE", () => complete.publish(2, 501));
  const scheduled = complete.publish(2, 100);

  assert.equal(scheduled.event.reason, "PUBLISHED");
  assert.equal(scheduled.state.initialEndsAt, 120500);
  assert.equal(scheduled.state.hardEndsAt, 720500);
  assert.equal(phaseAt("PUBLISHED", 500, 120500, 499), "SCHEDULED");
  reject("NOT_STARTED", () => scheduled.placeBid(offer("a"), null, 499));
  reject("INVALID_TRANSITION", () => scheduled.edit(3, { start: Price.parse("1") }));
  assert.equal(scheduled.placeBid(offer("a"), null, 500).auction.state.version, 4);
  assert(Object.isFrozen(scheduled.state));
  assert(Object.isFrozen(scheduled.event));
  assert.equal(complete.state.publishedAt, null);
});

test("LOT-02: отмена и истечение срока без ставок необратимы", () => {
  assert.equal(draft.cancel(1, "Ошибка описания", 0).event, null);
  const cancelled = lot.cancel(2, "Ошибка описания", 119999);

  assert.equal(cancelled.event.reason, "CANCELLED");
  reject("BIDDING_CLOSED", () => cancelled.placeBid(offer("a"), null, 119999));
  reject("BIDDING_CLOSED", () => lot.cancel(2, "Ошибка описания", 120000));
  assert.equal(lot.close(null, 119999), null);
  const unsold = lot.close(null, 120000);

  assert.equal(unsold.outcome, "UNSOLD");
  assert.equal(unsold.winner, null);
  assert.equal(unsold.auction.close(null, 120001), null);
  reject("INVALID_TRANSITION", () => unsold.auction.publish(3, 120001));
});

test("LOT-02: из терминальных состояний нет переходов даже после восстановления", () => {
  const first = lot.placeBid(offer("a"), null, 119999);

  assert.equal(first.auction.close(first.accepted, 120000), null);
  reject("BIDDING_CLOSED", () => lot.placeBid(offer("a"), null, 120000));

  for (const final of [
    draft.cancel(1, "Ошибка описания", 0),
    lot.cancel(2, "Ошибка описания", 1),
    lot.close(null, 120000).auction,
    first.auction.close(first.accepted, first.endsAt).auction,
  ]) {
    const restored = AuctionAggregate.restore(final.state);
    const { version } = restored.state;

    reject("INVALID_TRANSITION", () => restored.edit(version, { city: null }));
    reject("INVALID_TRANSITION", () => restored.publish(version, 1));
    reject("INVALID_TRANSITION", () => restored.cancel(version, "Ошибка описания", 1));
    reject("BIDDING_CLOSED", () => restored.placeBid(offer("b"), null, 1));
    assert.equal(restored.close(null, 720001), null);
  }
});

test("LOT-03: 31, 30, 8 секунд и жёсткая граница", () => {
  for (const [t, end, want] of [
    [89000, 120000, 120000],
    [90000, 120000, 120000],
    [112000, 120000, 142000],
    [707000, 710000, 720000],
  ]) {
    const snapshot = AuctionAggregate.restore({ ...lot.state, endsAt: end });
    const result = snapshot.placeBid(offer("buyer"), null, t);

    assert.equal(result.endsAt, want);
    assert.equal(result.auction.event.previousEndsAt, end);
    assert.equal(result.auction.event.endsAt, want);
    assert.equal(result.auction.state.version, 3);
    assert.equal(snapshot.state.endsAt, end);
  }
});

test("BID-01 BID-02: допустимая сумма, смена лидера и единственный победитель", () => {
  for (const v of ["0", "00", "-1", "1.5", 1500, "1e9", "100000000000001"])
    reject("INVALID_PRICE", () => Price.parse(v));
  reject("OWN_AUCTION", () => lot.placeBid(offer("seller"), null, 100));
  reject("BID_TOO_LOW", () => lot.placeBid(offer("a", "9999999"), null, 100));
  const first = lot.placeBid(offer("a"), null, 100);
  const leader = first.accepted;

  assert.equal(first.release, null);
  assert.deepEqual(leader, { bidId: "bid-a", orgId: "a", price: terms.start, ordinal: 1 });
  assert.throws(() => first.auction.close(null, 120000), /inconsistent leader/);
  reject("HAS_BIDS", () => first.auction.cancel(3, "Ошибка описания", 101));
  reject("ALREADY_LEADING", () => first.auction.placeBid(offer("a", "10500000"), leader, 101));
  reject("BID_TOO_LOW", () => first.auction.placeBid(offer("b", "10499999"), leader, 101));
  const second = first.auction.placeBid(offer("b", "10625001"), leader, 112000);

  assert.equal(second.release, leader);
  assert.equal(second.accepted.ordinal, 2);
  assert.equal(second.nextMinimum.toString(), "11125001");
  assert.equal(second.auction.state.version, 4);
  assert.equal(second.auction.event.reason, "BID_ACCEPTED");
  assert.throws(() => second.auction.close(leader, 142000), /inconsistent leader/);
  const winner = second.accepted;
  const result = second.auction.close(winner, 142013);

  assert.equal(result.lagMs, 13);
  assert.equal(result.winner, winner);
  assert.equal(result.winner.orgId, "b");
  assert.equal(result.auction.event.price.minor, 10625001n);
  assert.equal(result.auction.state.status, "SOLD");
  assert.equal(result.auction.state.version, 5);
  assert.equal(result.auction.close(winner, 142017), null);
});

test("Продление ограничено жёстким сроком, при равенстве времени ставка опоздала", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 120000, max: 720000 }),
      fc.integer({ min: 0, max: 120000 }),
      (end, remaining) => {
        const snapshot = AuctionAggregate.restore({ ...lot.state, endsAt: end });
        const bid = () => snapshot.placeBid(offer("a"), null, end - remaining);
        if (!remaining) return reject("BIDDING_CLOSED", bid);

        const { endsAt } = bid();

        assert(endsAt >= end && endsAt <= 720000);
        if (remaining >= 30000) assert.equal(endsAt, end);
        else assert(endsAt === 720000 || endsAt - end + remaining === 30000);
      },
    ),
    { seed: 427, numRuns: 1000 },
  );
});

test("Минимум точен до копейки, в том числе при исчерпании диапазона цен", () => {
  const max = 100000000000000n;
  const amount = fc.bigInt({ min: 1n, max });

  fc.assert(
    fc.property(amount, fc.bigInt({ min: 1n, max: max - 1n }), (price, step) => {
      const auction = AuctionAggregate.draft("id", "seller", "manager", {
        ...terms,
        start: Price.parse("1"),
        step: Price.parse(String(step)),
      }).publish(1, 0);
      const first = auction.placeBid(offer("a", String(price)), null, 1);
      const bid = (p) => first.auction.placeBid(offer("b", String(p)), first.accepted, 2);
      const next = price + step;

      if (next > max) {
        assert.equal(first.nextMinimum, null);

        return reject("PRICE_LIMIT_REACHED", () => bid(max));
      }

      assert.equal(first.nextMinimum.minor, next);
      reject("BID_TOO_LOW", () => bid(next - 1n));
      assert.equal(bid(next).accepted.price.minor, next);
    }),
    { seed: 428, numRuns: 1000 },
  );
});
