import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { io } from "socket.io-client";
import { botScenarios } from "./bot-scenarios.mjs";
import { sameDocument } from "./navigation.mjs";

// Compose синхронно пересоздаёт proxy. До переключения закрываем соединения с прежним процессом.
async function signIn(origin, account, password) {
  const response = await fetch(`${origin}/api/v1/auth/login`, {
    method: "POST",
    headers: { origin, connection: "close", "content-type": "application/json" },
    body: JSON.stringify({ email: account.email, password }),
  });

  assert.equal(response.status, 200);
  const { csrfToken } = await response.json();
  const cookie = response.headers
    .getSetCookie()
    .map((v) => v.split(";")[0])
    .join("; ");
  const auth = { csrfToken, userId: account.actorId, orgId: account.orgId };
  const headers = {
    cookie,
    origin,
    connection: "close",
    "X-Organization-Id": account.orgId,
    "X-CSRF-Token": csrfToken,
  };

  async function api(path, body) {
    const response = await fetch(
      origin + "/api/v1" + path,
      body === undefined
        ? { headers }
        : {
            method: "POST",
            headers: {
              ...headers,
              "Content-Type": "application/json",
              "Idempotency-Key": randomUUID(),
            },
            body: JSON.stringify(body),
          },
    );

    assert(response.ok, `${path}: ${response.status}`);

    return response.status === 204 ? null : response.json();
  }

  return { api, auth, cookie };
}

function open(origin, { auth, cookie }, source = origin) {
  return io(origin, {
    path: "/socket.io/devtools",
    auth,
    extraHeaders: { Cookie: cookie, Origin: source },
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    timeout: 5000,
  });
}

async function rejected(socket) {
  try {
    await new Promise((resolve, reject) => {
      socket.once("connect_error", resolve);
      socket.once("connect", () => reject(new Error("DevTools: сеанс принят без полномочий")));
    });
  } finally {
    socket.close();
  }
}

const command = (socket, type, args = {}) =>
  socket.timeout(10000).emitWithAck("command", { type, ...args });

export async function verifyDevToolsMode(origin, compose, overlay) {
  const round = JSON.parse(compose("run", "--rm", "--no-deps", "tools", "demo:round"));
  const owner = await signIn(origin, round.accounts[0], round.password);

  async function disabled() {
    const page = await fetch(`${origin}/devtools?org=${owner.auth.orgId}`, {
      headers: { cookie: owner.cookie, connection: "close" },
      signal: AbortSignal.timeout(10000),
    });
    const raw = await page.text();

    assert([200, 404].includes(page.status) && raw.includes("Страница недоступна"));
    assert(!raw.includes("Торговые боты") && !raw.includes("availableMinor"));
    assert.equal(overlay(["ps", "-a", "-q", "devtools"]).length, 0);
  }

  await disabled();

  try {
    overlay(["up", "-d", "--no-deps", "--wait", "devtools", "web", "proxy"]);
    await verifyBots(origin, round);
  } finally {
    overlay(["rm", "--stop", "--force", "devtools"]);
    compose("up", "-d", "--no-deps", "--wait", "web", "proxy");
  }

  await disabled();
  assert.equal((await owner.api("/wallet")).availableMinor, "30000000");
  console.log("DEV-01: обычный выпуск → DevTools → обычный выпуск без потери баланса");
  console.log("TF-CHECK tests/e2e/devtools.mjs#verifyDevToolsMode");
}

export async function verifyCredit(origin, session, foreign) {
  const { api, auth, cookie } = session;

  await rejected(open(origin, session, "https://example.invalid"));
  await rejected(open(origin, { auth, cookie: "" }));
  await rejected(open(origin, { auth, cookie: `${cookie}; ${cookie}` }));
  for (const invalid of [
    { orgId: foreign.orgId },
    { userId: foreign.actorId },
    { csrfToken: "bad" },
  ])
    await rejected(open(origin, { cookie, auth: { ...auth, ...invalid } }));

  const socket = open(origin, session);
  const key = randomUUID();

  try {
    assert.equal((await command(socket, "status")).running, false);
    assert.equal((await api("/wallet")).availableMinor, "0");
    assert.equal((await command(socket, "credit", { amountMinor: "1", key })).ok, false);
    assert.equal((await command(socket, "credit")).ok, false);
    const receipts = await Promise.all([
      command(socket, "credit", { key }),
      command(socket, "credit", { key }),
    ]);

    assert(receipts.every((r) => r.ok && r.transactionId));
    assert.equal(receipts[0].transactionId, receipts[1].transactionId);
    assert.equal(receipts.filter((r) => r.replayed).length, 1);
    assert.equal((await api("/wallet")).availableMinor, "15000000");
  } finally {
    socket.close();
  }

  const replay = open(origin, session);

  try {
    assert.equal((await command(replay, "credit", { key })).replayed, true);
    assert.equal((await api("/wallet")).availableMinor, "15000000");
  } finally {
    replay.close();
  }

  console.log("DEV-01: отказ без полномочий, одна выдача при гонке и повторе после reconnect");
  console.log("TF-CHECK tests/e2e/devtools.mjs#verifyCredit");

  return key;
}

export async function verifySkeleton(page, link) {
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const skeleton = [...document.querySelectorAll('[role="status"]')]
        .find((node) => node.textContent.includes("Проверяем состояние ботов"))
        ?.querySelector('[data-slot="skeleton"]');

      if (!skeleton) return;

      const style = getComputedStyle(skeleton);

      window.skeletonVisible =
        skeleton.getAttribute("aria-hidden") === "true" &&
        skeleton.getBoundingClientRect().height > 0 &&
        style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
        style.animationName === "none";
      observer.disconnect();
    });

    observer.observe(document.body, { childList: true, subtree: true });
  });
  await link.click();
  await page.getByRole("button", { name: "Запустить ботов" }).waitFor();
  assert(await page.evaluate(() => window.skeletonVisible), "UI-03: статичный скелетон не виден");
  assert.equal(await page.locator('main [data-slot="skeleton"]').count(), 0);
  console.log("TF-CHECK tests/e2e/devtools.mjs#verifySkeleton");
}

export async function verifyBots(origin, { accounts, password, auctionId }) {
  const [seller, buyer] = accounts;
  const session = await signIn(origin, seller, password);
  const key = await verifyCredit(origin, session, buyer);
  const other = await signIn(origin, buyer, password);
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });
  const peer = open(origin, other);
  const socket = open(origin, session);

  try {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const [name, value] = session.cookie.split("=");

    await context.addCookies([{ name, value, url: origin }]);
    const page = await context.newPage();
    const errors = [];

    page.on("pageerror", (e) => errors.push(e.name));
    await page.goto(`/wallet?org=${seller.orgId}`);
    const link = page.getByRole("link", { name: "DevTools", exact: true });

    await link.waitFor();
    const verify = await sameDocument(page, true);
    const record = `command:${JSON.stringify([seller.actorId, seller.orgId, "DEVTOOLS_CREDIT", "wallet"])}`;

    await page.evaluate(
      ({ name, key }) => {
        sessionStorage.setItem(
          name,
          JSON.stringify({ name, key, createdAt: Date.now(), body: {} }),
        );
      },
      { name: record, key },
    );
    await verifySkeleton(page, link);
    const button = (name) => page.getByRole("button", { name, exact: true });

    // Запоздавший ответ мог уже удалить запись, пока показана кнопка повтора.
    await button("Повторить пополнение").waitFor();
    await page.evaluate((name) => sessionStorage.removeItem(name), record);
    await button("Повторить пополнение").click();
    await page.locator("#wallet [role=alert], #wallet [role=status]").first().waitFor();
    assert.equal(
      (await session.api("/wallet")).availableMinor,
      "15000000",
      "Повтор создал новую выдачу",
    );
    assert.match(await page.locator("#wallet [role=alert]").innerText(), /предыдущую операцию/);
    await page.getByRole("link", { name: "Выписка →" }).click();
    await page.getByRole("heading", { name: "Кошелёк", exact: true }).waitFor();
    await link.click();
    await button("Пополнить кошелёк").click();
    await button("Отмена").click();
    assert.equal((await session.api("/wallet")).availableMinor, "15000000");
    await button("Пополнить кошелёк").click();
    await button("Подтвердить пополнение").press("Enter");
    await page
      .getByText(/300\s000/)
      .first()
      .waitFor();
    assert.equal((await session.api("/wallet")).availableMinor, "30000000");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await botScenarios({ page, session, auctionId, socket, peer, command });
    await verify();
    assert.deepEqual(errors, []);
    assert((await command(socket, "start")).ok);
    await session.api("/auth/logout", {});
    assert.equal((await command(socket, "credit", { key: randomUUID() })).ok, false);
    await delay(9000);
    assert.equal((await command(peer, "status")).running, false);
    console.log("DEV-02: встречные ставки на лоты владельца и ботов, остановка и отзыв сеанса");
    console.log("TF-CHECK tests/e2e/devtools.mjs#verifyBots");
  } finally {
    socket.close();
    peer.close();
    await browser.close();
  }
}
