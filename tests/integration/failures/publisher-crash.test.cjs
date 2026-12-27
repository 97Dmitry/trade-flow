require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { fork, execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: pause } = require("node:timers/promises");
const { api, cli } = require("../../support/apps.cjs");

const Redis = api("ioredis");
const { createApp } = api("./dist/main.js");
const { AppDataSource: db } = api("./dist/bootstrap/database.js");
const { TimeService, OutboxPublisher, OutboxService } = api("@tradeflow/platform");
const { reconcile } = api("@tradeflow/ledger");
const { checkHoldMismatch } = require("./hold-mismatch.cjs");

async function interrupt(at, eventId = "") {
  const worker = fork(require.resolve("../../support/process-interruption.cjs"), [at, eventId], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const exited = once(worker, "exit");

  try {
    const [stage] = await Promise.race([
      once(worker, "message", { signal: AbortSignal.timeout(18000) }),
      exited.then(() => {
        throw Error(`Worker exited before ${at}`);
      }),
    ]);

    assert.equal(stage, at);
  } finally {
    worker.kill("SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
  }
}

async function outage() {
  const { accounts, auctionId, password } = JSON.parse(
    execFileSync(process.execPath, [cli.resolve("./dist/main.js"), "demo:round"]),
  );
  const app = await createApp();

  try {
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();

    const post = async (path, body, headers = {}, status = 200) => {
      const res = await fetch(url + "/api/v1" + path, {
        method: "POST",
        headers: {
          origin: process.env.ALLOWED_ORIGINS,
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      });

      assert.equal(res.status, status, path);

      return res;
    };

    const login = async ({ email, orgId }) => {
      const response = await post("/auth/login", { email, password });

      return {
        cookie: response.headers.get("set-cookie").split(";")[0],
        "x-organization-id": orgId,
        "x-csrf-token": (await response.json()).csrfToken,
        "idempotency-key": randomUUID(),
      };
    };

    const seller = await login(accounts[0]),
      buyer = await login(accounts[1]),
      challenger = await login(accounts[2]);
    // Только часы тестового API сдвинуты. Перезапускаемый worker работает по часам PostgreSQL.
    const apiTime = new Date(Date.now() - 240000);

    app.get(TimeService).now = async () => apiTime;
    const lot = "/auctions/" + auctionId;

    await post(lot + "/publish", { expectedVersion: 1 }, seller);
    assert.equal((await (await fetch(url + "/api/v1/health/ready")).json()).redis, "degraded");
    const placed = await post(lot + "/bids", { amountMinor: "10000000" }, buyer, 201);
    const correlation = placed.headers.get("x-request-id");

    assert.ok(correlation);
    const [context] = await db.query(
      `
        SELECT count(*)::int events
        FROM outbox o
        JOIN audit_log a ON a.request_id = o.correlation_id
        WHERE a.action = 'BID_ACCEPTED'
          AND a.request_id = $1
      `,
      [correlation],
    );

    assert.equal(context.events, 2);
    await checkHoldMismatch(app, db, auctionId, () =>
      post(lot + "/bids", { amountMinor: "10500000" }, challenger, 500),
    );
    const snapshot = async () =>
      db.query(
        `
          SELECT
            a.status,
            a.version,
            h.status hold,
            (
              SELECT count(*)::int
              FROM deals
              WHERE auction_id = a.id
            ) deals,
            (
              SELECT count(*)::int
              FROM integration_events
              WHERE aggregate_id = a.id
            ) facts,
            (
              SELECT count(*)::int
              FROM journal_transactions
              WHERE kind = 'SETTLE'
                AND auction_id = a.id
            ) settlements
          FROM auctions a
          JOIN holds h ON h.auction_id = a.id
          WHERE a.id = $1
        `,
        [auctionId],
      );
    const before = await snapshot();

    assert.deepEqual(before, [
      { status: "PUBLISHED", version: 3, hold: "ACTIVE", deals: 0, settlements: 0, facts: 4 },
    ]);
    await interrupt("settle");
    assert.deepEqual(await snapshot(), before);
    await interrupt("deal");
    assert.deepEqual(await snapshot(), before);
    assert.ok((await reconcile()).ok);
    await interrupt("committed");
    assert.deepEqual(await snapshot(), [
      { status: "SOLD", version: 4, hold: "CAPTURED", deals: 1, settlements: 1, facts: 7 },
    ]);
    assert.ok((await reconcile()).ok);
    const publisher = new OutboxPublisher(app.get(OutboxService));

    publisher.onModuleInit();

    try {
      await publisher.publishBatch();
    } finally {
      publisher.onModuleDestroy();
    }

    const delayed = await db.query(`SELECT * FROM outbox WHERE aggregate_id = $1`, [auctionId]);

    assert.equal(delayed.length, 3);
    assert.ok(delayed.every((e) => !e.published_at));
    assert.ok(delayed.some((e) => e.last_error === "BROKER_UNAVAILABLE"));
    console.log(
      "FAIL-04: три SIGKILL, откат внутри SETTLE и после сделки, единственный расчёт после commit",
    );
    console.log("TF-CHECK tests/integration/failures/publisher-crash.test.cjs#outage");
  } finally {
    await app.close();
  }
}

async function recover() {
  await db.initialize();
  const observer = new Redis(process.env.REDIS_URL);
  let publisher;

  try {
    const [sold] = await db.query(
      `
        SELECT *
        FROM outbox
        WHERE stream = 'auction'
          AND payload ->> 'reason' = 'SOLD'
          AND published_at IS NULL
      `,
    );
    const results = () =>
      db.query(
        `
          SELECT id
          FROM notifications
          WHERE source_event_id = $1
          ORDER BY id
        `,
        [sold.event_id],
      );
    const before = await results();

    assert.equal(before.length, 2);
    let deliveries = 0;

    observer.on("message", (_, raw) => {
      if (JSON.parse(raw).eventId === sold.event_id) deliveries++;
    });
    await observer.subscribe("stream:auction");
    await interrupt("published", sold.event_id);
    assert.equal(deliveries, 1);
    const [leased] = await db.query("SELECT * FROM outbox WHERE event_id = $1", [sold.event_id]);

    assert.ok(!leased.published_at && leased.lease_token);
    publisher = new OutboxPublisher(new OutboxService(new TimeService()));
    publisher.onModuleInit();
    const end = Date.now() + 45000;

    do {
      await pause(250);
      await publisher.publishBatch();
      assert.ok(Date.now() < end, "Outbox recovery timed out");
    } while (
      deliveries < 2 ||
      (
        await db.query(`
          SELECT 1
          FROM outbox
          WHERE published_at IS NULL
          LIMIT 1
        `)
      ).length
    );

    assert.equal(deliveries, 2);
    assert.deepEqual(await results(), before);
    assert.ok((await reconcile()).ok);
    console.log("TF-CHECK tests/integration/failures/publisher-crash.test.cjs#recover");
    console.log(
      "FAIL-03: Redis остановлен, HTTP и расчёт доступны, SIGKILL после publish, повтор после истечения lease без новых уведомлений",
    );
  } finally {
    observer.disconnect();
    publisher?.onModuleDestroy();
    await db.destroy();
  }
}

(process.argv[2] === "outage" ? outage() : recover()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
