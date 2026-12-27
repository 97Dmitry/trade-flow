const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AuctionNotFound } = require("../dist/application/ports/auction-transaction.port");
const { AuctionQueries } = require("../dist/application/queries/auction.queries");
const { project } = require("../dist/application/queries/auction-card");
const { Price } = require("../dist/domain");

const org = { id: "buyer", role: "TRADER" };
const state = {
  id: "lot",
  sellerOrgId: "seller",
  creatorId: "user",
  leadingBidId: "bid",
  status: "PUBLISHED",
  startsAt: 1000,
  endsAt: 2000,
  start: Price.parse("100"),
  step: Price.parse("5"),
  bidCount: 1,
};

function details(overrides = {}, viewer = org) {
  const queries = new AuctionQueries({
    details: async () => ({
      card: project(state, new Date(1000), "125"),
      isSeller: false,
      sellerMember: false,
      participated: true,
      leading: false,
      bids: { items: [], nextCursor: null },
      ...overrides,
    }),
  });

  return queries.details("lot", "actor", viewer);
}

test("Карточка не раскрывает идентификаторы продавца, лидера и внутренние признаки", async () => {
  const card = await details();

  assert.equal(card.phase, "LIVE");
  assert.equal(card.canBid, true);
  assert.equal(card.participation, "OUTBID");
  assert.equal(card.nextMinAmountMinor, "130");
  for (const key of [
    "sellerOrgId",
    "creatorId",
    "leadingBidId",
    "sellerMember",
    "participated",
    "leading",
  ])
    assert.equal(key in card, false);
});

test("Участник продавца, лидер и наблюдатель не получают разрешение ставки", async () => {
  assert.equal((await details({ sellerMember: true })).canBid, false);
  assert.equal((await details({}, { ...org, role: "VIEWER" })).canBid, false);
  const leader = await details({ leading: true });

  assert.equal(leader.canBid, false);
  assert.equal(leader.isLeading, true);
  assert.equal(leader.participation, "LEADING");
  const closed = project({ ...state, status: "SOLD" }, new Date(2000), "125");
  const winner = await details({ card: closed, leading: true });

  assert.equal(winner.isLeading, false);
  assert.equal(winner.participation, "WON");
  assert.equal((await details({ card: closed })).participation, "LOST");
});

test("На границе завершения и на потолке цены ставка недоступна", async () => {
  const ended = await details({ card: project(state, new Date(2000), "125") });

  assert.equal(ended.phase, "SETTLING");
  assert.equal(ended.canBid, false);
  const capped = await details({ card: project(state, new Date(1000), "100000000000000") });

  assert.equal(capped.nextMinAmountMinor, null);
  assert.equal(capped.canBid, false);
});

test("Недоступный лот скрыт и в карточке, и в истории", async () => {
  const queries = new AuctionQueries({ details: async () => null, history: async () => null });

  await assert.rejects(queries.details("lot", "actor", org), AuctionNotFound);
  await assert.rejects(queries.history("lot", org, {}), AuctionNotFound);
});
