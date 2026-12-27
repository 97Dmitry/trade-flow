const { createDemoCredits } = require("../dist/cli");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { TransactionLedger } = require("../dist/application/ledger-writer");
const { Money } = require("../dist/domain/money");
const { LedgerWriter } = require("../dist/infrastructure/ledger-writer");

const leader = { orgId: "a", bidId: "first", amountMinor: "10000000" };
const active = { ...leader, id: "old", walletId: "wa" };
const lock = { auctionId: "lot", orgId: "b", leader };
const next = { auctionId: "lot", orgId: "b", bidId: "second", amountMinor: "10500000", at: 888 };
const sale = {
  auctionId: "lot",
  buyerOrgId: "a",
  sellerOrgId: "b",
  amountMinor: "10000000",
  at: 888,
};

function fixture(hold = active) {
  const calls = [];
  const wallets = {
    async lockWallets(ids) {
      calls.push(["wallets", ...ids]);

      return new Map(ids.map((id) => [id, { id: `w${id}`, available: 15000000n }]));
    },
    async lockHold(id) {
      calls.push(["hold", id]);

      return hold;
    },
    async resolveHold(...args) {
      calls.push(args);
    },
    async reserve(input, walletId, at) {
      calls.push([input.bidId, walletId, at]);
    },
  };
  const journal = {
    async append(posting) {
      calls.push([posting.kind, posting.businessRef]);
      const ids = new Set(posting.entries.map((e) => e.ownerId));

      return { transactionId: "tx", wallets: [...ids].map((orgId) => ({ orgId, version: "2" })) };
    },
  };

  return { calls, ledger: new TransactionLedger(wallets, journal) };
}

test("FIN-03: несовпадение резерва и лидера прерывает команду до записей", async () => {
  for (const hold of [
    null,
    ...["orgId", "bidId", "walletId", "amountMinor"].map((key) => ({ ...active, [key]: "99" })),
  ]) {
    const { ledger, calls } = fixture(hold);

    await assert.rejects(ledger.lockForBid(lock), /FIN-03/);
    await assert.rejects(ledger.replaceHold(next), /FIN-03/);
    assert.deepEqual(calls, [
      ["wallets", "b", "a"],
      ["hold", "lot"],
    ]);
  }

  await assert.rejects(fixture().ledger.lockForBid({ ...lock, leader: null }), /FIN-03/);
});

test("FIN-03: первая ставка, затем запрет повторного расходования блокировки", async () => {
  const { ledger, calls } = fixture(null);

  assert.deepEqual(await ledger.lockForBid({ ...lock, leader: null }), { available: 15000000n });
  await ledger.replaceHold(next);
  await assert.rejects(ledger.replaceHold(next), /FIN-03/);
  await assert.rejects(ledger.lockForBid(lock), /already used/);
  assert.deepEqual(calls, [
    ["wallets", "b"],
    ["hold", "lot"],
    ["second", "wb", 888],
    ["HOLD", "second"],
  ]);
});

test("FIN-03: замена возвращает версии обоих кошельков в порядке RELEASE → HOLD", async () => {
  const { ledger, calls } = fixture();

  await ledger.lockForBid(lock);
  assert.deepEqual(await ledger.replaceHold(next), {
    wallets: [
      { orgId: "a", version: "2" },
      { orgId: "b", version: "2" },
    ],
  });
  assert.deepEqual(calls.slice(2), [
    ["old", "RELEASED", 888],
    ["RELEASE", "first"],
    ["second", "wb", 888],
    ["HOLD", "second"],
  ]);
});

test("FAIL-01: исключение после RELEASE передаётся вызывающему коду до нового HOLD", async () => {
  const { ledger, calls } = fixture();
  const append = ledger.journal.append.bind(ledger.journal);

  ledger.journal.append = async (posting) => {
    const result = await append(posting);
    if (posting.kind === "RELEASE") throw new Error("interrupt");

    return result;
  };

  await ledger.lockForBid(lock);
  await assert.rejects(ledger.replaceHold(next), /interrupt/);
  assert.deepEqual(calls.slice(2), [
    ["old", "RELEASED", 888],
    ["RELEASE", "first"],
  ]);
});

test("FIN-04: расчёт полностью расходует проверенный резерв", async () => {
  for (const key of ["auctionId", "buyerOrgId", "sellerOrgId", "amountMinor"]) {
    const { ledger, calls } = fixture();

    await ledger.lockForBid(lock);
    await assert.rejects(ledger.settle({ ...sale, [key]: "1" }), /FIN-03/);
    assert.equal(calls.length, 2);
  }

  const { ledger, calls } = fixture();

  await ledger.lockForBid(lock);
  assert.equal((await ledger.settle(sale)).transactionId, "tx");
  assert.deepEqual(calls.slice(2), [
    ["old", "CAPTURED", 888],
    ["SETTLE", "lot"],
  ]);
});

test("FIN-02: баланс хранит точные копейки, проверяет валюту и диапазон", () => {
  assert.equal(Money.balance("9007199254740993", "RUB").minor, 9007199254740993n);
  assert.throws(() => Money.balance("1", "USD"));
  assert.throws(() => Money.balance("-1", "RUB"));
  assert.throws(() => Money.balance("9223372036854775808", "RUB"));
});

test("Запись и демозачисление требуют действующую транзакцию", () => {
  assert.throws(() => new LedgerWriter().inTransaction({}), /active transaction/);
  assert.throws(
    () => createDemoCredits({ queryRunner: { isTransactionActive: false } }),
    /active transaction/,
  );
});
