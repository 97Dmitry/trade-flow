const { db, fixture } = require("../../support/auction-fixture.cjs");
const assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { api } = require("../../support/apps.cjs");

const { TimeService } = api("@tradeflow/platform");
const { OrganizationCommands } = api("@tradeflow/organization");
const { createDemoCredits } = api("@tradeflow/ledger/cli");
const seed = Number(process.env.TF_RACE_SEED ?? Date.now()) >>> 0;
const codes = (results) => results.map((r) => r.body.code ?? "ACCEPTED").sort();

async function wallets(f) {
  const a = await f.account("Покупатель A"),
    b = await f.account("Покупатель Б");
  const same = await f.lot();
  const outcomes = await f.unit.race(
    () => f.bid(a, same),
    () => f.bid(b, same),
  );

  assert.deepEqual(codes(outcomes), ["ACCEPTED", "BID_TOO_LOW"]);
  const state = await f.inspect(same);

  assert.deepEqual([state.active, state.holds, state.bid_count, state.version], [1, 1, 1, 3]);
  const loser = state.leader === a.orgId ? b : a;
  const x = await f.lot(),
    y = await f.lot();
  const attempts = await f.unit.race(
    () => f.bid(loser, x),
    () => f.bid(loser, y),
  );

  assert.deepEqual(codes(attempts), ["ACCEPTED", "INSUFFICIENT_FUNDS"]);
  assert.deepEqual(await f.wallet(loser), { available_minor: "5000000", held_minor: "10000000" });
  assert.equal((await f.inspect(x)).holds + (await f.inspect(y)).holds, 1);
}

async function cross(f) {
  const a = await f.account("Первая"),
    b = await f.account("Вторая");
  const x = await f.lot("5000000"),
    y = await f.lot("5000000");

  assert.equal((await f.bid(a, x, "5000000")).status, 201);
  assert.equal((await f.bid(b, y, "5000000")).status, 201);
  assert.deepEqual(
    codes(
      await f.unit.race(
        () => f.bid(a, y, "5500000"),
        () => f.bid(b, x, "5500000"),
      ),
    ),
    ["ACCEPTED", "ACCEPTED"],
  );

  for (const [id, buyer] of [
    [x, b],
    [y, a],
  ]) {
    const state = await f.inspect(id);

    assert.deepEqual(
      [state.leader, state.active, state.holds, state.bid_count],
      [buyer.orgId, 1, 2, 2],
    );
    assert.deepEqual(await f.wallet(buyer), { available_minor: "9500000", held_minor: "5500000" });
  }
}

async function joinSeller(f) {
  const buyer = await f.account("Будущий сотрудник");
  const id = await f.lot();
  const orgs = f.app.get(OrganizationCommands);
  const { email } = await f.one("SELECT email_normalized email FROM users WHERE id = $1", [
    buyer.actorId,
  ]);
  const { token } = await orgs.inviteMember(f.seller.orgId, email, "VIEWER", f.seller.actorId);
  const blocker = db.createQueryRunner();

  await blocker.connect();
  const pending = [];
  let results;

  try {
    await blocker.startTransaction();
    const [{ pid }] = await blocker.query(
      `
        SELECT pg_backend_pid() pid
        FROM wallets
        WHERE org_id = $1
        FOR UPDATE
      `,
      [buyer.orgId],
    );

    // Наблюдаем реальную цепочку: кошелёк → ставка → принятие приглашения.
    const waitForBlock = async (holder, command) => {
      pending.push(command);
      const finished = command.then(
        () => true,
        () => true,
      );
      const deadline = Date.now() + 3000;

      while (Date.now() < deadline) {
        const [waiting] = await f.rows(
          "SELECT pid FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))",
          [holder],
        );
        if (waiting) return waiting.pid;

        if (await Promise.race([finished, pause(5)])) {
          await command;
          assert.fail(`Команда завершилась без ожидания PID ${holder}`);
        }
      }

      assert.fail(`Нет ожидания PID ${holder}`);
    };

    const bidding = await waitForBlock(pid, f.bid(buyer, id));

    await waitForBlock(bidding, orgs.acceptInvitation(token, buyer.actorId));
  } finally {
    if (blocker.isTransactionActive) await blocker.rollbackTransaction();
    await blocker.release();
    results = await Promise.allSettled(pending);
  }

  const [bid, joined] = results;
  if (bid.status === "rejected") throw bid.reason;
  if (joined.status === "rejected") throw joined.reason;
  assert.equal(bid.value.status, 201);
  assert.equal(joined.value.orgId, f.seller.orgId);
  // Запрет ставить на лот продавца — результат команды после проверки
  // полномочий у покупателя. Выход из компании продавца его не отменяет.
  const next = await f.lot("5000000");
  const key = randomUUID();
  const send = () => f.bid(buyer, next, "5000000", key);
  const denied = await send();

  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, "OWN_AUCTION");
  assert.equal(denied.replayed, false);
  await orgs.revokeMembership(f.seller.orgId, buyer.actorId, f.seller.actorId);
  assert.deepEqual(await send(), { ...denied, replayed: true });
  assert.equal((await f.inspect(next)).bid_count, 0);
  assert.equal((await f.bid(buyer, next, "5000000")).status, 201);
  assert.equal((await f.inspect(id)).bid_count, 1);
}

async function waitPastDeadline(f) {
  const buyer = await f.account("Ожидание");
  const [{ now }] = await f.rows("SELECT clock_timestamp() AS now");

  f.clock(+now - 119750);
  const id = await f.lot();

  f.clock(null);
  const blocker = db.createQueryRunner();

  await blocker.connect();
  let pending;

  try {
    await blocker.startTransaction();
    const [{ pid }] = await blocker.query(
      `
        SELECT pg_backend_pid() pid
        FROM wallets
        WHERE org_id = $1
        FOR UPDATE
      `,
      [buyer.orgId],
    );
    const blocked = async () =>
      f.one(
        `
          SELECT
            EXISTS (
              SELECT FROM pg_stat_activity
              WHERE $1 = ANY (pg_blocking_pids(pid))
            ) blocked,
            clock_timestamp() >= ends_at expired
          FROM auctions
          WHERE id = $2
        `,
        [pid, id],
      );

    pending = Promise.allSettled([f.bid(buyer, id)]);
    let result = await blocked();

    while (!result.blocked && !result.expired) {
      await pause(5);
      result = await blocked();
    }

    assert.ok(result.blocked && !result.expired, "Запрос должен ждать кошелёк до дедлайна");

    while (!result.expired) {
      await pause(10);
      result = await blocked();
    }
  } finally {
    if (blocker.isTransactionActive) await blocker.rollbackTransaction();
    await blocker.release();
  }

  const [outcome] = await pending;
  if (outcome.status === "rejected") throw outcome.reason;
  assert.equal(outcome.value.body.code, "BIDDING_CLOSED");
  assert.deepEqual(
    await f.rows(
      `
        SELECT id
        FROM auctions
        WHERE id = $1
          AND ends_at <> initial_ends_at
      `,
      [id],
    ),
    [],
  );
  assert.equal((await f.inspect(id)).holds, 0);
  assert.ok(await f.closeNext());
  assert.equal((await f.inspect(id)).status, "UNSOLD");
}

async function closing(f) {
  const actor = await f.account("Продление");
  // Внедрённое время оставляет ставке 1 мс, старый срок виден фоновому сканеру.
  const end = Date.now() - 60000;

  f.clock(end - 120000);
  const id = await f.lot();

  f.clock(end - 1);
  const trading = f.app.get(TimeService),
    lock = trading.now;
  let skipped = false;

  trading.now = async function (...args) {
    const result = await lock.apply(this, args);

    if (!skipped) {
      skipped = true;
      f.clock(end);
      assert.equal(await f.closeNext(), false);
    }

    return result;
  };

  let bid;

  try {
    bid = await f.bid(actor, id);
  } finally {
    trading.now = lock;
  }

  assert.ok(skipped);
  assert.equal(Date.parse(bid.body.endsAt), end + 29999);
  assert.equal(await f.closeNext(), false);
  assert.equal((await f.inspect(id)).active, 1);
  f.clock(end + 29999);
  assert.deepEqual((await f.unit.race(f.closeNext, f.closeNext)).sort(), [false, true]);
  const state = await f.inspect(id);

  assert.deepEqual([state.status, state.settlements, state.deals, state.active], ["SOLD", 1, 1, 0]);
}

async function cancel(f) {
  const actor = await f.account("Отмена"),
    id = await f.lot();
  const [bid, cancel] = await f.unit.race(
    () => f.bid(actor, id),
    () => f.cancel(id),
  );
  const state = await f.inspect(id);

  if (cancel.status === 200) {
    assert.equal(bid.body.code, "BIDDING_CLOSED");
    assert.deepEqual(
      [state.status, state.active, state.holds, state.bid_count],
      ["CANCELLED", 0, 0, 0],
    );
  } else {
    assert.equal(cancel.body.code, "VERSION_CONFLICT");
    assert.equal(bid.status, 201);
    assert.deepEqual(
      [state.status, state.active, state.holds, state.bid_count],
      ["PUBLISHED", 1, 1, 1],
    );
  }
}

async function boundaries(f) {
  const a = await f.account("Точная сумма"),
    b = await f.account("Покупатель со вторым трейдером");
  const id = await f.lot(),
    other = await f.lot();

  for (const raw of ["0", "-1", "1.1", 1, "1e9", "100000000000001"]) {
    await assert.rejects(
      async () => f.bid(b, id, raw),
      (e) => e.code === "INVALID_PRICE",
    );
  }

  assert.equal((await f.bid(b, id, "9999999")).body.code, "BID_TOO_LOW");
  assert.equal((await f.bid(b, id, "10000001")).status, 201);
  const trader = await f.account("Другой сотрудник");

  await f.unit.run((m) =>
    m.query(`INSERT INTO memberships (user_id, org_id, role) VALUES ($1, $2, 'TRADER')`, [
      trader.actorId,
      b.orgId,
    ]),
  );
  assert.equal(
    (await f.bid({ ...b, actorId: trader.actorId }, id, "11000001")).body.code,
    "ALREADY_LEADING",
  );
  assert.equal((await f.bid(a, id, "10500000")).body.code, "BID_TOO_LOW");
  assert.equal((await f.bid(a, id, "10500008")).status, 201);
  assert.deepEqual(
    (
      await f.rows(
        `
          SELECT amount_minor
          FROM bids
          WHERE auction_id = $1
          ORDER BY ordinal
        `,
        [id],
      )
    ).map((b) => b.amount_minor),
    ["10000001", "10500008"],
  );
  const key = randomUUID();
  const rejected = await f.bid(a, other, "10000000", key);

  assert.equal(rejected.body.code, "INSUFFICIENT_FUNDS");
  const receipt = await f.one(
    `
      SELECT expires_at = 'infinity'::timestamptz AS permanent
      FROM idempotency_keys
      WHERE operation = 'PLACE_BID'
        AND key = $1
    `,
    [key],
  );

  assert.equal(receipt.permanent, true);
  await f.unit.run((m) => createDemoCredits(m).credit(a.orgId, "topup", "5500008"));
  assert.deepEqual(await f.bid(a, other, "10000000", key), { ...rejected, replayed: true });

  for (const [lot, amount] of [
    [id, "10000000"],
    [other, "10000001"],
  ]) {
    await assert.rejects(f.bid(a, lot, amount, key), (e) => e.code === "IDEMPOTENCY_CONFLICT");
  }

  assert.equal((await f.bid(a, other)).status, 201);
  assert.equal((await f.wallet(a)).available_minor, "0");
  console.log("TF-CHECK tests/integration/auctions/races.test.cjs#boundaries");
  console.log(
    "BID-01 BID-02 IDEM-02: валидация, копейки, второй трейдер, нулевой остаток, сохранённый отказ после пополнения",
  );
}

async function main() {
  console.log(`TF_RACE_SEED=${seed}`);
  const f = await fixture();
  let n = seed;

  try {
    await boundaries(f);

    for (let i = 0; i < 20; i++) {
      const scenarios = [wallets, cross, waitPastDeadline, closing, cancel, joinSeller];

      while (scenarios.length) {
        n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
        const [scenario] = scenarios.splice(n % scenarios.length, 1);

        f.clock(null);

        try {
          await scenario(f);
          if (i === 19)
            console.log(`TF-CHECK tests/integration/auctions/races.test.cjs#${scenario.name}`);
        } catch (error) {
          console.error(`iteration=${i + 1} scenario=${scenario.name}`);
          throw error;
        }
      }

      await f.verify();
    }

    console.log(
      "RACE-01 RACE-02 RACE-03 RACE-04 RACE-05 RACE-06: 20 серий, разные соединения, независимая сверка",
    );
  } finally {
    await f.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
