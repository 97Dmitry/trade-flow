const assert = require("node:assert/strict");
const test = require("node:test");
const { AuctionNotFound, AuctionRejection, InsufficientFunds } = require("@tradeflow/auction");
const { compete } = require("../dist/devtools/trading");

const bot = { orgId: "buyer", actorId: "operator", interest: "equipment", extraSteps: 2 };
const lot = {
  id: "auction",
  title: "Проверка",
  seller: "seller",
  leader: null,
  category: "equipment",
  start: "10000",
  step: "100",
  current: null,
  minimum: "10000",
};

function market(
  placeBid,
  auctions = [lot],
  balances = [{ orgId: bot.orgId, available: "1000000", currency: "RUB" }],
) {
  const manager = {
    query: async (sql) => (sql.includes("wallets") ? balances : auctions),
  };

  return {
    get: () => ({
      snapshot: async (read) => read(manager),
      placeBid,
    }),
  };
}

test("DEV-02: ожидаемый отказ ставки не прерывает торги", async () => {
  const errors = [
    [new InsufficientFunds(), "FUNDS"],
    [new AuctionNotFound(), "CLOSED"],
    [new AuctionRejection("BID_TOO_LOW", "Цена изменилась"), "OUTBID"],
    [new AuctionRejection("BIDDING_CLOSED", "Торги завершены"), "CLOSED"],
    [new AuctionRejection("ALREADY_LEADING", "Уже лидер"), "LEADER"],
  ];

  for (const [error, reason] of errors) {
    const app = market(async () => {
      throw error;
    });
    const result = await compete(
      app,
      [bot],
      ["seller"],
      {
        bidsPerLot: 3,
        maxSteps: 2,
        maxBidMinor: "25000",
      },
      new Map(),
    );

    assert.equal(result.reason, reason);
  }

  const broken = market(async () => {
    throw Error("Нарушение инварианта");
  });

  await assert.rejects(
    compete(
      broken,
      [bot],
      ["seller"],
      {
        bidsPerLot: 3,
        maxSteps: 2,
        maxBidMinor: "25000",
      },
      new Map(),
    ),
    /инварианта/,
  );
});

test("DEV-02: дорогие лоты, собственная компания и лидер не блокируют встречные ставки", async () => {
  const { presets } = require("../dist/devtools/settings");
  const config = { ...presets.active, maxBidMinor: "12500", bidsPerLot: 2 };
  const counts = new Map();
  const bids = [];
  const tooExpensive = { ...lot, id: "limit", start: "12501" };
  const mine = { ...lot, id: "own", seller: bot.orgId };
  const leading = { ...lot, id: "leading", leader: bot.orgId, current: "12000" };
  const possible = { ...lot, current: "12400" };
  const app = market(
    async (bid) => {
      bids.push(bid);

      return { status: 201 };
    },
    [tooExpensive, mine, leading, possible],
  );
  const result = await compete(app, [bot], ["seller", bot.orgId], config, counts);

  assert.equal(result.skipped.reason, "CEILING");
  assert.equal(result.amountMinor, "12500");
  assert.deepEqual(
    bids.map(({ auctionId, amountMinor }) => [auctionId, amountMinor]),
    [["auction", "12500"]],
  );
  assert.equal(counts.get("auction"), 1);

  for (const [auction, reason] of [
    [mine, "SELLER"],
    [leading, "LEADER"],
    [tooExpensive, "CEILING"],
  ]) {
    const one = market(() => assert.fail("Недопустимая ставка"), [auction]);

    assert.equal((await compete(one, [bot], [auction.seller], config, counts)).reason, reason);
  }

  const poor = market(
    () => assert.fail(),
    [lot],
    [{ orgId: bot.orgId, available: "9999", currency: "RUB" }],
  );

  assert.equal((await compete(poor, [bot], ["seller"], config, counts)).reason, "FUNDS");
  counts.set("auction", 2);
  assert.equal(
    (
      await compete(
        market(() => assert.fail()),
        [bot],
        ["seller"],
        config,
        counts,
      )
    ).reason,
    "LIMIT",
  );
});

test("DEV-02: чередование целей, лимит группы и разнообразие публикаций", () => {
  const { targets } = require("../dist/devtools/simulation");
  const { terms } = require("../dist/devtools/listings");
  const { presets } = require("../dist/devtools/settings");

  for (const ownerShare of [0, 1, 50, 60, 99, 100]) {
    const run = { priority: 100 - ownerShare, settings: { ...presets.rush, ownerShare } };
    const order = Array.from({ length: 100 }, () => targets(run));

    assert.equal(order.filter(([first]) => first === "company").length, ownerShare);
    assert(order.every((groups) => groups.length === (ownerShare && ownerShare < 100 ? 2 : 1)));
    if (ownerShare) assert.equal(order[0][0], "company");
  }

  let previous;

  for (let i = 0; i < 100; i++) {
    const listing = terms(
      { ...presets.active, minStartMinor: "100", maxStartMinor: "101" },
      previous,
    );

    assert(["100", "101"].includes(listing.startMinor));
    assert.notEqual(previous?.amountMinor, listing.startMinor);
    assert.notEqual(previous?.title, listing.title);
    assert(BigInt(listing.stepMinor) > 0n);
    assert(listing.durationSeconds >= 180 && listing.durationSeconds <= 480);
    previous = { title: listing.title, amountMinor: listing.startMinor };
  }

  const fixed = terms({
    ...presets.calm,
    minStartMinor: "1000000000",
    maxStartMinor: "1000000000",
  });

  assert.equal(fixed.startMinor, "1000000000");
});

test("DEV-02: настройки ограничивают нагрузку группы и суммы до запуска", () => {
  const { presets, parseSettings } = require("../dist/devtools/settings");
  const values = presets.active;

  for (const preset of Object.values(presets)) assert.deepEqual(parseSettings(preset), preset);
  for (const count of [1, 100]) assert.equal(parseSettings({ ...values, count }).count, count);
  for (const invalid of [
    { count: 0 },
    { count: 101 },
    { count: "1" },
    { count: 1.5 },
    { minutes: 31 },
    { bidMinSeconds: 0 },
    { bidMaxSeconds: 301 },
    { lotMinSeconds: 4 },
    { lotMinSeconds: 45, lotMaxSeconds: 44 },
    { bidMinSeconds: 60, bidMaxSeconds: 1 },
    { minDurationMinutes: 1 },
    { maxDurationMinutes: 121 },
    { bidding: false, publishing: false },
    { publishing: 1 },
    { minStartMinor: 100 },
    { maxStartMinor: "1000000001" },
    { minStartMinor: "200", maxStartMinor: "199" },
    { maxBidMinor: "5000000001" },
    { minStartMinor: "01" },
    { ownerShare: -1 },
    { ownerShare: 101 },
    { maxSteps: 6 },
    { bidsPerLot: 31 },
    { auctionId: "anything" },
    { amountMinor: "1" },
    { orgId: "other" },
  ])
    assert.equal(parseSettings({ ...values, ...invalid }), null);
  for (const invalid of [null, [], {}, "active"]) assert.equal(parseSettings(invalid), null);
});

test("DEV-02: один запуск на стенд и остановка до первого действия", async () => {
  const { Simulation } = require("../dist/devtools/simulation");
  const { presets, parseSettings } = require("../dist/devtools/settings");
  const owner = { sessionId: "session", actorId: "owner", orgId: "company" };
  const group = new Simulation({ get: () => assert.fail("Не ожидалось обращение к хранилищу") });
  const publish = parseSettings({ ...presets.calm, bidding: false });
  const bid = parseSettings({ ...presets.rush, publishing: false, count: 100 });

  assert(publish && bid);
  assert(group.start(owner, publish));
  assert(group.start(owner, bid));
  assert.deepEqual(group.status(owner).settings, publish, "Повтор изменил активный запуск");

  for (const peer of [
    { ...owner, actorId: "other" },
    { ...owner, orgId: "other" },
  ]) {
    assert.deepEqual(group.status(peer), { running: true, owned: false });
    assert.equal(group.start(peer, bid), false);
    assert.equal(await group.stop(peer), false);
  }

  assert(await group.stop(owner));
  assert.equal(group.status(owner).running, false);
  assert.equal(group.status(owner).ready, 0);
  assert.deepEqual(group.status(owner).events, []);
  assert(group.start(owner, bid));
  assert.equal(group.status(owner).settings.count, 100);
  assert(await group.stop());
  assert.equal(group.status(owner).bids, 0);
  assert.equal(group.status(owner).lots, 0);
});
