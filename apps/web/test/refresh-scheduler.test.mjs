import assert from "node:assert/strict";
import test from "node:test";
import { createRefreshScheduler } from "../src/views/auction-details/model/refresh-scheduler.ts";

// Таймеры и время API идут по одним управляемым часам.
function clock() {
  const queue = new Map();
  let now = 0,
    id = 0;

  return {
    now: () => now,
    pending: () => queue.size,
    setTimeout(run, delay) {
      queue.set(++id, { run, at: now + delay });

      return id;
    },
    clearTimeout(id) {
      queue.delete(id);
    },
    async until(end) {
      // Пропускаем завершение запроса и продолжение refresh перед следующим таймером.
      for (;;) {
        await Promise.resolve();
        await Promise.resolve();
        const [key, task] = [...queue].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!task || task.at > end) break;
        queue.delete(key);
        now = task.at;
        task.run();
      }

      now = end;
    },
  };
}

test("F2: старт через 30 суток не переполняет таймер и не вытесняет сверку", async () => {
  const time = clock();
  const starts = [];
  const scheduler = createRefreshScheduler(
    {
      ...time,
      setTimeout(run, ms) {
        assert.ok(ms <= 15000);

        return time.setTimeout(run, ms);
      },
    },
    async () => {
      starts.push(time.now());

      return { auction: 1, nextMs: 30 * 86400000 - time.now() };
    },
    assert.fail,
  );

  scheduler.connect("live");
  await time.until(30000);
  assert.deepEqual(starts, [0, 15000, 30000]);
  scheduler.stop();
  assert.equal(time.pending(), 0);
});

test("F2: 600 событий за 18 секунд, сверка не вытеснена потоком", async () => {
  const time = clock(),
    starts = [],
    delays = [];
  let version = 0,
    displayed = 0;
  const scheduler = createRefreshScheduler(
    time,
    async () => {
      starts.push(time.now());
      const snapshot = version;

      await new Promise((resolve) => time.setTimeout(resolve, 10));
      while (displayed < snapshot) delays.push(time.now() - ++displayed * 30);

      return { auction: snapshot };
    },
    assert.fail,
  );

  scheduler.connect("live");

  for (let i = 1; i <= 600; i++) {
    await time.until(i * 30);
    scheduler.auctionChanged(++version);
  }

  assert.ok(displayed >= 590);
  assert.ok(starts.includes(15000));
  await time.until(19000);
  const first = starts[1] - 30,
    max = Math.max(...delays);

  console.log({ readsAfterInitial: starts.length - 1, firstMs: first, maxToDisplayMs: max });
  assert.ok(first <= 250);
  assert.ok(starts.length < 150);
  assert.ok(max <= 300);
  assert.equal(displayed, 600);
  scheduler.stop();
  assert.equal(time.pending(), 0);
});

test("LIVE-01: быстрый reconnect не ждёт зависшее чтение и игнорирует поздний ответ", async () => {
  const time = clock();
  const requests = [];
  const writes = [];
  const scheduler = createRefreshScheduler(
    time,
    async (signal) => {
      // Транспорт может завершиться даже после отмены.
      const snapshot = await new Promise((resolve) => {
        requests.push({ signal, resolve, at: time.now() });
      });
      if (!signal.aborted) writes.push(snapshot.auction);

      return snapshot;
    },
    assert.fail,
  );

  scheduler.connect("live");
  scheduler.refresh();
  await time.until(20);
  scheduler.connect("offline");
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(time.pending(), 0);
  scheduler.auctionChanged(5);
  await time.until(30);
  scheduler.connect("polling");
  assert.equal(requests[1].at, 30);
  assert.equal(requests[1].signal.aborted, false);

  requests[0].resolve({ auction: 99, nextMs: 1 });
  await time.until(50);
  scheduler.connect("live");
  scheduler.refresh();
  assert.equal(requests.length, 2, "поздний finally не освобождает новое чтение");
  requests[1].resolve({ auction: 4 });
  await time.until(50);
  assert.equal(requests[2].at, 50, "после ACK нужна одна сверка");
  requests[2].resolve({ auction: 4 });
  await time.until(199);
  assert.equal(requests.length, 3);
  await time.until(200);
  assert.equal(requests[3].at, 200, "цель из offline сохраняется, окно F2 — 150 мс");
  requests[3].resolve({ auction: 5 });
  await time.until(1000);
  assert.deepEqual(writes, [4, 4, 5]);
  assert.equal(requests.length, 4);
  scheduler.stop();
  assert.equal(time.pending(), 0);
});

test("LIVE-02: пропущенный сигнал, потеря сокета и возврат из offline", async () => {
  const time = clock(),
    starts = [];
  let version = 1,
    displayed;
  const scheduler = createRefreshScheduler(
    time,
    async () => {
      starts.push(time.now());
      displayed = version;

      return { auction: version };
    },
    assert.fail,
  );

  scheduler.connect("live");
  await time.until(1);
  version++;
  await time.until(20000);
  assert.equal(displayed, 2);
  scheduler.connect("polling");
  await time.until(21000);
  scheduler.connect("polling");
  await time.until(26000);
  assert.deepEqual(starts, [0, 15000, 20000, 23000, 26000]);
  scheduler.connect("offline");
  scheduler.auctionChanged(++version);
  await time.until(40000);
  assert.equal(displayed, 2);
  scheduler.connect("live");
  assert.equal(displayed, 3);
  scheduler.stop();
});

test("F2: разные цели, пропуски и дубли во время запроса, один запрос за раз", async () => {
  const time = clock(),
    starts = [];
  const replies = [
    { auction: 3, wallet: "9007199254740993" },
    { auction: 5, wallet: "9007199254740994" },
    { auction: 7, wallet: "9007199254740994" },
  ];
  const scheduler = createRefreshScheduler(
    time,
    async () => {
      starts.push(time.now());
      await new Promise((resolve) => time.setTimeout(resolve, 400));

      return replies.shift();
    },
    assert.fail,
  );

  scheduler.auctionChanged(3);
  await time.until(1000);
  assert.deepEqual(starts, []);
  scheduler.connect("live");
  scheduler.walletChanged("9007199254740994");
  scheduler.walletChanged("9007199254740992");
  await time.until(1600);
  scheduler.auctionChanged(7);
  scheduler.auctionChanged(5);
  await time.until(2600);
  scheduler.auctionChanged(7);
  scheduler.walletChanged("9007199254740994");
  scheduler.walletChanged("NaN");
  await time.until(3000);
  assert.deepEqual(starts, [1000, 1550, 2100]);
  scheduler.stop();
});

test("F2: смена компании отменяет старую сессию и позднюю запись в кеш", async () => {
  const time = clock(),
    writes = [];
  let old;

  function session(org) {
    return createRefreshScheduler(
      time,
      async (signal) => {
        if (org === "A") old = signal;
        await new Promise((resolve) => time.setTimeout(resolve, org === "A" ? 500 : 10));
        if (!signal.aborted) writes.push(org);

        return { auction: 1, nextMs: 1000 };
      },
      assert.fail,
    );
  }

  const a = session("A"),
    b = session("B");

  a.connect("live");
  a.refresh();
  a.stop();
  assert.equal(old.aborted, true);
  b.connect("live");
  await time.until(1010);
  assert.deepEqual(writes, ["B"]);
  await time.until(1020);
  assert.deepEqual(writes, ["B", "B"]);
  b.stop();
  assert.equal(time.pending(), 0);
});

test("F2: ошибка чтения не запускает частые повторы при отставании", async () => {
  const time = clock(),
    starts = [],
    errors = [];
  const scheduler = createRefreshScheduler(
    time,
    async () => {
      starts.push(time.now());
      if (starts.length === 1) throw Error("offline");

      return { auction: 20 };
    },
    (e) => errors.push(e.message),
  );

  scheduler.connect("live");

  for (let i = 1; i <= 20; i++) {
    await time.until(i * 100);
    scheduler.auctionChanged(i);
  }

  await time.until(4000);
  assert.deepEqual(starts, [0, 3000]);
  assert.deepEqual(errors, ["offline"]);
  scheduler.stop();
});

test("F2: перезапрос при восстановлении соединения, уже достигнутая цель не требует чтения", async () => {
  const time = clock(),
    starts = [];
  const scheduler = createRefreshScheduler(
    time,
    async () => {
      starts.push(time.now());
      await new Promise((resolve) => time.setTimeout(resolve, 300));

      return { auction: 9 };
    },
    assert.fail,
  );

  scheduler.connect("polling");
  await time.until(100);
  scheduler.connect("live");
  scheduler.refresh();
  await time.until(400);
  scheduler.auctionChanged(9);
  await time.until(1000);
  assert.deepEqual(starts, [0, 300]);
  scheduler.stop();
});
