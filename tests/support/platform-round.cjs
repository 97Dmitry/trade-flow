const { connectionString } = require("./database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { api, cli } = require("./apps.cjs");

const { TimeService, AppDataSource, DatabaseService, KafkaRelay } = api("@tradeflow/platform");

function url(user) {
  const u = new URL(connectionString);

  u.username = `tf_${user}`;
  u.password = process.env[user.toUpperCase() + "_DB_PASSWORD"];

  return u.href;
}

async function until(test, what, ms = 30000) {
  const end = Date.now() + ms;

  do {
    const value = await test();
    if (value) return value;
    await delay(100);
  } while (Date.now() < end);

  throw Error(`Timeout: ${what}`);
}

async function flush(b) {
  const relay = new KafkaRelay(url("relay"), b.auth("relay"));

  try {
    let total = 0;

    for (let i = 0; i < 1000; i++) {
      const result = await relay.flush();

      assert.equal(result.retry + result.blocked, 0);
      if (!result.claimed) return total;
      total += result.published;
    }

    throw Error("Backlog did not drain");
  } finally {
    await relay.close();
  }
}

async function round({ start = Date.now() - 240000 } = {}) {
  const { accounts, auctionId, password } = JSON.parse(
    execFileSync(process.execPath, [cli.resolve("./dist/main.js"), "demo:round"]),
  );
  const app = await api("./dist/main.js").createApp();

  try {
    await app.listen(0, "127.0.0.1");

    const clock = (t) => {
      app.get(TimeService).now = async () => new Date(t);
    };

    clock(start);
    const base = (await app.getUrl()) + "/api/v1";
    const sessions = [];

    async function request(who, path, method = "GET", body, status = 200, extra = {}) {
      const response = await fetch(base + path, {
        method,
        headers: {
          origin: process.env.ALLOWED_ORIGINS,
          ...sessions[who],
          ...(body ? { "content-type": "application/json", "idempotency-key": randomUUID() } : {}),
          ...extra,
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      assert.equal(
        response.status,
        status,
        `${method} ${path}: ${response.status} instead of ${status}`,
      );
      const data = await response.json();
      if (who === -1)
        sessions.push({
          cookie: response.headers.get("set-cookie").split(";")[0],
          "x-organization-id": accounts[sessions.length].orgId,
          "x-csrf-token": data.csrfToken,
        });

      return data;
    }

    for (const { email } of accounts) await request(-1, "/auth/login", "POST", { email, password });
    await request(0, `/auctions/${auctionId}/publish`, "POST", { expectedVersion: 1 });
    const bid = (who, amountMinor) =>
      request(who, `/auctions/${auctionId}/bids`, "POST", { amountMinor }, 201);
    const rows = (q, args) => AppDataSource.query(q, args);

    async function closeNext() {
      const { Test } = api("@nestjs/testing");
      const { AuctionSettlementModule } = api("@tradeflow/auction/nest");
      const { CloseAuctionHandler } = api("@tradeflow/auction");
      // The running API owns the lifetime of this process's connection pool.
      const worker = await Test.createTestingModule({ imports: [AuctionSettlementModule] })
        .overrideProvider(DatabaseService)
        .useValue({})
        .overrideProvider(TimeService)
        .useValue(app.get(TimeService))
        .compile();

      try {
        return await worker.get(CloseAuctionHandler).closeNext();
      } finally {
        await worker.close();
      }
    }

    return {
      app,
      auctionId,
      accounts,
      sessionCookie: (who) => sessions[who].cookie,
      start,
      clock,
      request,
      rows,
      bid,
      closeNext,
      close: () => app.close(),
    };
  } catch (e) {
    await app.close();
    throw e;
  }
}

module.exports = { url, until, flush, round };
