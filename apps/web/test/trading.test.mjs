import assert from "node:assert/strict";
import test from "node:test";
import { minor, decimal, money } from "../src/shared/lib/money.ts";
import { clock, remaining } from "../src/entities/auction/model/auction-clock.ts";
import { mergeSnapshot } from "../src/views/auction-details/model/merge-snapshot.ts";
import { mergeBidPages, restoreBidPages } from "../src/entities/bid/model/merge-bid-pages.ts";

test("История: две страницы, сдвиг на три ставки, дубль и разрыв ordinal", async () => {
  function page(start, count = 5) {
    return {
      items: Array.from({ length: count }, (_, i) => ({
        id: `bid-${start - i}`,
        ordinal: start - i,
      })),
      nextCursor: String(start - count),
    };
  }

  const two = mergeBidPages(page(20), page(15));
  const updated = mergeBidPages(page(23), two);

  assert.deepEqual(updated, page(23, 13));
  assert.deepEqual(mergeBidPages(page(23), updated), updated);
  assert.equal(mergeBidPages(page(31), updated), null);
  const cursors = [];
  const restored = await restoreBidPages(page(36), updated, async (cursor) => {
    cursors.push(cursor);

    return page(Number(cursor));
  });

  assert.deepEqual(cursors, ["31", "26"]);
  assert.deepEqual(restored, page(36, 26));
  assert.deepEqual(mergeBidPages(page(38), restored), page(38, 28));
  assert.deepEqual(
    await restoreBidPages(page(36), updated, async () => page(31, 25)),
    page(36, 30),
  );
  await assert.rejects(
    restoreBidPages(page(36), updated, async () => page(36)),
    /порядок/,
  );
});

test("Сумма за всю партию: ввод и форматирование без потери копеек", () => {
  for (const value of ["0", "1", "100", "10101", "999999999999999"]) {
    assert.equal(minor(decimal(value)), value);
  }

  assert.equal(money("-12345678900"), "-123 456 789,00 ₽");
  assert.equal(minor("0.1"), "10");

  for (const value of ["1e3", "-1", "1,000", "10.00₽", "00", "", "10000000000000"]) {
    assert.equal(minor(value), null);
  }
});

const live = {
  card: {
    version: 2,
    phase: "LIVE",
    serverTime: "2026-02-01T00:00:00.000Z",
    endsAt: "2026-02-01T00:02:00.000Z",
  },
  synchronizedAt: 50,
  wallet: { version: "9007199254740992" },
};

test("Версии кошелька и лота движутся независимо при запоздавшем HTTP-ответе", () => {
  const newer = {
    ...live,
    card: { ...live.card, version: 3 },
    wallet: { version: "9007199254740991" },
  };

  assert.deepEqual(mergeSnapshot(live, newer), { ...live, card: newer.card });
  const late = {
    ...live,
    card: { ...live.card, version: 1 },
    wallet: { version: "9007199254740993" },
    synchronizedAt: 80,
  };

  assert.deepEqual(mergeSnapshot(live, late), { ...live, wallet: late.wallet });
});

test("Фаза меняется без изменения версии, таймер опирается на serverTime", () => {
  const expired = {
    ...live,
    card: { ...live.card, phase: "SETTLING", serverTime: live.card.endsAt },
  };

  assert.deepEqual(mergeSnapshot(live, expired), expired);
  assert.deepEqual(mergeSnapshot(expired, live), expired);
  assert.equal(remaining(expired, 120050), null);
  assert.equal(remaining(live, 120049), 1);
  assert.equal(remaining(live, 120051), 0);
  assert.equal(clock(remaining(live, 1050)), "00:01:59");
  assert.equal(clock(86400), "24:00:00");
});
