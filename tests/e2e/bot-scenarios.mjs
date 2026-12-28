import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

async function expensiveLot(api) {
  const categoryId = (await api("/categories")).items[0].id;
  const { id, version } = await api("/auctions", {
    title: "Производственная линия",
    description: "Стоимость превышает предельную ставку всей группы.",
    quantity: 1,
    unit: "шт.",
    city: "Тверь",
    categoryId,
    startsAt: "now",
    durationSeconds: 180,
    startMinor: "5000000001",
    stepMinor: "10000",
  });

  await api(`/auctions/${id}/publish`, { expectedVersion: version });

  return id;
}

async function observe(status, done) {
  const until = Date.now() + 75000;

  do {
    const state = await status();

    assert(
      state.ok && state.running && !state.failed,
      `DEV-02: остановка: ${state.failure ?? "нет сеанса"}`,
    );
    if (done(state)) return state;
    await delay(500);
  } while (Date.now() < until);

  assert.fail("DEV-02: нет ожидаемых событий торгов");
}

function counterbid(events) {
  const bids = events.filter((e) => e.kind === "bid" && e.group === "bots");

  return bids.find((bid, i) => bids.slice(i + 1).some((e) => e.lot.id === bid.lot.id));
}

function checkPace(events, kind, seconds) {
  const actions = events.filter((e) => e.kind === kind);

  assert(actions.length >= 2);

  for (let i = 1; i < actions.length; i++) {
    assert(
      actions[i - 1].at - actions[i].at >= seconds * 1000,
      "Частота умножилась на число ботов",
    );
  }
}

export async function botScenarios({ page, session, auctionId, socket, peer, command }) {
  const status = () => command(socket, "status");
  const { api } = session;
  const { presets } = await status();
  const start = page.getByRole("button", { name: "Запустить ботов" });
  const stop = page.getByRole("button", { name: "Остановить ботов" });
  const profile = page.locator("#bot-profile");
  const log = page.getByRole("region", { name: "Журнал торгов" });

  for (const patch of [
    { count: 101 },
    { bidMinSeconds: 0 },
    { orgId: session.auth.orgId },
    { auctionId },
  ]) {
    const response = await command(socket, "start", { settings: { ...presets.active, ...patch } });

    assert.deepEqual(response, { ok: false, code: "INVALID_COMMAND" });
  }

  assert.equal((await status()).running, false);
  assert.equal(await profile.inputValue(), "active");
  await profile.selectOption("calm");
  assert.equal(await page.locator("#count").inputValue(), String(presets.calm.count));
  await page.locator("#count").fill("1");
  await page.getByText(/Один бот может покупать ваши лоты/).waitFor();
  await page.locator("#ownerShare").fill("0");
  await page.locator("#bidMaxSeconds").fill("1");
  await start.click();
  await page.getByText(/Минимальный интервал/).waitFor();
  assert.equal((await status()).running, false);
  await page.locator("#bidMinSeconds").fill("1");
  await start.click();
  await stop.waitFor();
  const solo = await observe(status, (s) => s.events.some((e) => e.reason === "SELLER"));

  assert.equal(solo.ready, 1);
  assert.equal(solo.bids, 0);
  assert.equal((await api(`/auctions/${solo.lastLotId}`)).bidCount, 0);
  await stop.click();
  await start.waitFor();
  assert.equal(await profile.inputValue(), "previous");
  assert.equal(await page.locator("#count").inputValue(), "1");

  await profile.selectOption("rush");
  assert.equal(await page.locator("#count").inputValue(), String(presets.rush.count));
  await page.locator("#count").fill("100");
  await page.locator("#bidMaxSeconds").fill("1");
  await page.locator("#lotMinSeconds").fill("5");
  await page.locator("#lotMaxSeconds").fill("5");
  await page.getByText("Цены и длительность торгов").click();
  await page.locator("#minStartMinor").fill("1000,01");
  await page.locator("#maxStartMinor").fill("5000,99");
  await page.getByText("Лимиты и шаг ставки").click();
  await page.locator("#maxBidMinor").fill("50000000");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const expensive = await expensiveLot(api);

  await start.click();
  await stop.waitFor();
  assert.equal((await command(peer, "stop")).ok, false);
  assert.equal((await command(peer, "start")).ok, false);
  assert.deepEqual(await command(peer, "status"), { ok: true, running: true, owned: false });
  const ready = await observe(status, (s) =>
    s.events.some((e) => e.reason === "CEILING" && e.lot.id === expensive),
  );

  assert.equal(ready.ready, 100);
  assert.equal(ready.settings.minStartMinor, "100001");
  assert.equal(ready.settings.maxStartMinor, "500099");
  assert.equal(ready.settings.maxBidMinor, "5000000000");
  // Лот владельца появился уже во время работы и должен получить встречные ставки.
  await api(`/auctions/${auctionId}/publish`, { expectedVersion: 1 });
  const state = await observe(
    status,
    (s) => s.companyBids >= 2 && s.lots >= 2 && counterbid(s.events),
  );
  const mine = await api(`/auctions/${auctionId}`);
  const theirs = await api(`/auctions/${counterbid(state.events).lot.id}`);
  const listings = state.events.filter((e) => e.kind === "publish");

  assert(mine.isSeller && mine.bidCount >= 2);
  assert(!theirs.isSeller && theirs.bidCount >= 2);
  assert.equal((await api(`/auctions/${expensive}`)).bidCount, 0);
  assert.equal((await api("/wallet")).availableMinor, "30000000");
  assert(state.events.length <= 20);
  assert(!/actorId|orgId|sessionId|availableMinor|email/.test(JSON.stringify(state.events)));
  checkPace(state.events, "bid", 1);
  checkPace(state.events, "publish", 5);
  assert.notEqual(listings[0].amountMinor, listings[1].amountMinor);
  assert.notEqual(listings[0].lot.title, listings[1].lot.title);
  for (const e of listings)
    assert(BigInt(e.amountMinor) >= 100001n && BigInt(e.amountMinor) <= 500099n);
  await log.getByText("Цена выше предела ставки").first().waitFor();
  await log.locator(`a[href*="${auctionId}"]`).first().waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await stop.click();
  await start.waitFor();
  const finished = await status();

  assert.equal(finished.running, false);
  assert.equal(finished.failed, false);
  await delay(1200);
  assert.equal((await status()).bids, finished.bids);
  const bid = page.getByRole("checkbox", { name: "Делать ставки" });
  const list = page.getByRole("checkbox", { name: "Создавать лоты" });

  await bid.uncheck();
  await list.uncheck();
  await start.click();
  await page.getByText("Включите ставки или публикацию лотов.").waitFor();
  assert.equal((await status()).running, false);
  await list.check();
  await start.click();
  await stop.waitFor();
  const listingsOnly = await observe(status, (s) => s.lots > 0);

  assert.equal(listingsOnly.settings.bidding, false);
  assert.equal(listingsOnly.bids, 0);
  assert(listingsOnly.events.every((e) => e.kind === "publish"));
  await stop.click();
  await start.waitFor();
  await list.uncheck();
  await bid.check();
  await page.locator("#ownerShare").fill("100");
  await start.click();
  await stop.waitFor();
  const bidsOnly = await observe(status, (s) => s.companyBids > 0);

  assert.equal(bidsOnly.settings.publishing, false);
  assert.equal(bidsOnly.lots, 0);
  assert(bidsOnly.events.every((e) => e.group === "company"));
  assert(bidsOnly.events.some((e) => e.kind === "bid" && e.lot.id === auctionId));
  assert.equal((await api("/wallet")).availableMinor, "30000000");
  await stop.click();
  await start.waitFor();
  console.log(
    "DEV-02: 1 → 100 ботов, лотов %d, ставок на компанию %d, на ботов %d",
    finished.lots,
    finished.companyBids,
    finished.bids - finished.companyBids,
  );
  console.log("TF-CHECK tests/e2e/bot-scenarios.mjs#botScenarios");
}
