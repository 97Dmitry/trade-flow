import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { guestNavigation, sameDocument } from "./navigation.mjs";
import { verifySellerIntent } from "./seller-intent.mjs";
import { verifyDraftPatch } from "./draft-patch.mjs";
import { verifySessionContext } from "./session-context.mjs";
import {
  verifyOrganizationContext,
  verifyOrganizationOnboarding,
} from "./organization-context.mjs";
import sellerProof from "../support/seller-proof.cjs";

async function capture(page, name) {
  if (process.env.TF_SCREENSHOTS !== "1") return;
  mkdirSync("artifacts/screens", { recursive: true });
  await page.screenshot({
    path: `artifacts/screens/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const text = (page, fragment, timeout = 8000) =>
  page.getByText(fragment).first().waitFor({ timeout });
const price = (page, amount, timeout = 5000) =>
  page.getByTestId("price").filter({ hasText: amount }).waitFor({ timeout });
const available = (page, amount) =>
  page.getByTestId("available").filter({ hasText: amount }).waitFor({ timeout: 5000 });

async function tabTo(locator) {
  // Дождаться интерактивности, но не выбирать элемент мышью или focus().
  await locator.click({ trial: true });
  const page = locator.page();

  for (let i = 0; i < 50; i++) {
    if (await locator.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }

  assert.fail(`Элемент недоступен через Tab: ${locator}`);
}

async function enter(locator) {
  await tabTo(locator);
  await locator.page().keyboard.press("Enter");
}

async function editByKeyboard(locator, value) {
  await tabTo(locator);
  const { keyboard } = locator.page();

  await keyboard.press("Control+a");
  await keyboard.insertText(value);
  assert.equal(await locator.inputValue(), value);
}

async function fits(page) {
  const dialog = await page.locator("dialog[open]").count();
  const label = page.locator(dialog ? "dialog[open] [data-training]" : '[data-training="page"]');

  assert.equal(await label.innerText(), "Учебные средства");
  const box = await label.boundingBox();
  const { width, height } = page.viewportSize();

  assert.ok(
    box &&
      box.width > 0 &&
      box.height > 0 &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= width + 1 &&
      box.y + box.height <= height + 1,
    `Пометка вне экрана ${width}`,
  );
  assert.ok(
    await label.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();

      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }),
    `Пометка перекрыта при ширине ${width}`,
  );
  const clipped = await page.evaluate(() => {
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll("button, time, .price, [role=alert], dialog[open]"),
    ];

    return nodes
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.tagName + " " + el.className);
  });

  assert.deepEqual(
    clipped,
    [],
    `Обрезан текст при ширине ${page.viewportSize().width}: ${clipped.join()}`,
  );
}

async function prepare(page, value) {
  const amount = page.getByLabel("Ставка за всю партию");

  await editByKeyboard(amount, value);
  await enter(button(page, "Сделать ставку"));
  await page.getByRole("dialog", { name: "Подтвердите ставку" }).waitFor();
  await fits(page);
}

async function publish(page) {
  let prompt;

  page.once("dialog", async (dialog) => {
    prompt = dialog.message();
    await dialog.accept();
  });
  const path = "/api/v1" + new URL(page.url()).pathname;
  let published = false;
  const response = page.waitForResponse((r) => {
    if (r.request().method() !== "POST" || !r.url().endsWith(path + "/publish")) return false;
    published = true;

    return true;
  });
  const snapshot = page.waitForResponse(
    async (r) =>
      published &&
      r.request().method() === "GET" &&
      r.url().endsWith(path) &&
      r.status() === 200 &&
      (await r.json()).status === "PUBLISHED",
  );

  await enter(button(page, "Опубликовать"));
  const res = await response;

  assert.match(prompt, /Учебные средства/);
  assert.equal(res.status(), 200);
  await text(page, "Идут торги");
  await text(page, "В эфире");
  const card = await (await snapshot).json();

  assert.equal(card.status, "PUBLISHED");

  return card;
}

// Этот модуль запускает только smoke.mjs на одноразовом локальном Compose-проекте.
export async function exercise(base, round, compose, lots, setOwner) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });
  const pages = [],
    errors = [],
    signals = [],
    trace = [];
  const start = performance.now();
  const deadline = setTimeout(() => {
    console.error("E2E: превышено время сценария (6 минут)");
    void browser.close();
  }, 360_000);

  // Никаких тел запросов, cookie, query, HTML и URL с токенами в CI.
  function record(page, request, status) {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith("/api/v1/")) return;
    trace.push({
      ms: Math.round(performance.now() - start),
      browser: pages.indexOf(page),
      route: pathname.replace(/[a-f0-9-]{36}/gi, ":id"),
      method: request.method(),
      status,
    });
  }

  try {
    await guestNavigation(browser, base);
    const lot = "/auctions/" + round.auctionId;

    async function signIn(account, i, password = round.password) {
      const context = await browser.newContext({
        baseURL: base,
        viewport: { width: [768, 390, 1440][i], height: 900 },
        locale: "ru-RU",
      });
      const page = await context.newPage();

      pages.push(page);
      page.setDefaultTimeout(9000);
      page.on("pageerror", (e) => errors.push(e.name));
      page.on("response", (r) => record(page, r.request(), r.status()));
      page.on("requestfailed", (r) => record(page, r, "failed"));
      page.on("websocket", (ws) =>
        ws.on("framereceived", ({ payload }) => {
          if (typeof payload === "string" && payload.startsWith("42["))
            signals.push(JSON.parse(payload.slice(2)));
        }),
      );
      await page.goto("/login");
      await page.locator('a[href="/register"]').waitFor();
      const verify = await sameDocument(page);

      await page.getByLabel("Электронная почта").fill(account.email);
      await page.getByLabel("Пароль").fill(password);
      await page.keyboard.press("Enter");
      await text(page, "Биржа лотов");
      await verify();
      assert.equal(await page.locator('a[href^="/devtools"]').count(), 0);
      await fits(page);

      return page;
    }

    const createRound = () =>
      JSON.parse(compose("run", "--rm", "--no-deps", "tools", "demo:round"));

    for (const verify of [verifySellerIntent, verifyDraftPatch]) {
      const fresh = createRound();
      const seller = await signIn(fresh.accounts[0], 2, fresh.password);

      await verify({
        seller,
        path: `/auctions/${fresh.auctionId}`,
        origin: base,
        inspect: (id) => sellerProof(compose, id),
      });
      await seller.context().close();
    }

    for (const verify of [verifyOrganizationContext, verifyOrganizationOnboarding]) {
      await verify({ base, browser, round: createRound() });
    }

    const participants = [];
    for (const [i, account] of round.accounts.entries())
      participants.push(await signIn(account, i));
    const [seller, a, b] = participants;
    const skipped = new Set();
    let duplicate = false;

    await seller.routeWebSocket(/\/socket\.io\//, (client) => {
      const upstream = client.connectToServer();

      upstream.onMessage((frame) => {
        if (typeof frame === "string" && frame.startsWith('42["auction.changed"')) {
          const [, event] = JSON.parse(frame.slice(2));

          if (event.reason === "BID_ACCEPTED") {
            if (event.bidCount === 1) {
              skipped.add(event.auctionId);

              return;
            }

            if (event.bidCount === 2) {
              duplicate = true;
              client.send(frame);
            }
          }
        }

        client.send(frame);
      });
    });
    await seller.setViewportSize({ width: 390, height: 900 });
    await seller.goto(lot + "/edit");
    await editByKeyboard(
      seller.getByLabel("Название"),
      "Партия серверов Dell PowerEdge R740, 8 шт. со склада",
    );
    await fits(seller);
    await enter(button(seller, "Сохранить черновик"));
    await seller.waitForURL(
      (url) => url.pathname === lot && url.searchParams.get("org") === round.accounts[0].orgId,
    );
    await price(seller, "100 000,00");
    await fits(seller);
    await a.goto(lot);
    await text(a, "Нет доступа");
    assert.ok(!(await a.content()).includes("PowerEdge"));
    const published = await publish(seller);

    await fits(seller);
    await seller.setViewportSize({ width: 768, height: 900 });
    await fits(seller);
    await Promise.all(
      [a, b].map(async (p) => {
        await p.goto(lot);
        await text(p, "В эфире");
        await price(p, "100 000,00");
        await fits(p);
      }),
    );
    await editByKeyboard(a.getByLabel("Ставка за всю партию"), "90000");
    await text(a, "Новый минимум");
    await fits(a);
    await enter(button(a, "Подставить минимум"));
    await enter(button(a, "Сделать ставку"));
    await a.keyboard.press("Escape");
    assert.ok(await button(a, "Сделать ставку").evaluate((el) => el === document.activeElement));
    console.log("UI-01 BASE-04: 390, 768, 1440 px, учебные средства, клавиатура, ошибки и фокус");

    // Потеря ответа ПОСЛЕ commit: не доставляем клиенту ни статус, ни квитанцию.
    const keys = [];
    let firstStatus;

    await a.route("**/bids", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      if (keys.length !== 1) return route.continue();

      const res = await route.fetch();

      firstStatus = res.status();
      await a.context().setOffline(true);
      await route.abort("failed");
    });
    await prepare(a, "100000");
    await enter(button(a, "Подтвердить"));
    await text(a, "Нет сети");
    assert.equal(firstStatus, 201);
    await text(a, "Проверяем ставку");
    await text(b, "История ставок · 1", 5000);
    await prepare(b, "105000");
    await enter(button(b, "Подтвердить"));
    await text(b, "Вы лидируете");
    await price(seller, "105 000,00");
    assert.ok(skipped.has(round.auctionId) && duplicate);
    assert.equal(await seller.locator("tbody tr").count(), 2);
    await capture(b, "bidding");
    const unread = a.getByTestId("unread-notifications");

    assert.equal(await unread.count(), 0);
    const reconnect = performance.now();

    await a.context().setOffline(false);
    await Promise.all([
      price(a, "105 000,00"),
      available(a, "150 000,00"),
      text(a, "Вашу ставку перебили", 5000),
      text(a, "История ставок · 2", 5000),
      unread.waitFor({ timeout: 5000 }),
    ]);
    const recovery = Math.ceil(performance.now() - reconnect);

    assert.ok(recovery <= 5000, `Восстановление заняло ${recovery} мс`);
    await text(a, "Ставка №1 принята");
    assert.ok(keys.length >= 2 && keys[0] && new Set(keys).size === 1);
    await price(a, "105 000,00");
    assert.equal(await a.locator("tbody tr").count(), 2);
    assert.equal(await a.getByText("Вы лидируете", { exact: false }).count(), 0);
    console.log(
      `LIVE-01 IDEM-01: offline, восстановление ${recovery} мс, потерянный ответ повторён с прежним ключом`,
    );

    compose("restart", "api");
    await Promise.all(participants.map((p) => text(p, "В эфире", 15000)));
    // Отдельный лот проверяет, что при чужой ставке в открытом диалоге
    // сумма не растёт автоматически. Остатки первого лота не затрагиваем.
    await seller.goto("/auctions/new");
    await seller.getByLabel("Название").fill("Кабель для серверных стоек");
    await fits(seller);
    await seller.getByLabel("Описание").fill("Набор новых кабелей питания с маркировкой, 12 шт.");
    await seller.getByLabel("Категория").selectOption({ index: 1 });

    for (const [field, value] of [
      ["Город", "Москва"],
      ["Количество", "12"],
      ["Единица измерения", "шт"],
      ["Цена всей партии", "99,90"],
      ["Минимальный шаг", "1"],
      ["Продолжительность", "120"],
    ]) {
      await seller.getByLabel(field).fill(value);
    }

    await enter(button(seller, "Сохранить черновик"));
    await price(seller, "99,90");
    const second = await publish(seller);

    await Promise.all(
      [a, b].map(async (p) => {
        await p.goto("/auctions/" + second.id);
        await text(p, "В эфире");
      }),
    );
    await prepare(a, "100");
    await prepare(b, "101,01");
    const missed = performance.now();

    await enter(button(b, "Подтвердить"));
    await text(a, "Условия изменились");
    assert.equal(await a.getByLabel("Ставка за всю партию").inputValue(), "100");
    assert.equal(await a.getByRole("dialog").count(), 0);
    await text(a, "Новый минимум: 102,01");
    await fits(a);
    await a.context().setOffline(true);
    await text(a, "Нет сети");
    await price(seller, "101,01", 20000);
    assert.ok(performance.now() - missed <= 20000 && skipped.has(second.id));
    console.log(
      `LIVE-02: пропуск версии, повтор, рестарт gateway, восстановление без последнего сигнала за ${Math.ceil(performance.now() - missed)} мс`,
    );
    await Promise.all(
      [seller, b].map(async (p) => {
        await p.goto(lot);
        await text(p, "В эфире");
      }),
    );
    console.log("LIVE-03: сумма в диалоге сохранена, автоматического повышения нет");
    // У А вторая независимая сессия. Первая остаётся без связи до окончания торгов.
    const another = await signIn(round.accounts[1], 1);

    await another.goto(lot);
    await text(another, "В эфире");
    await text(another, /00:00:1[5-9]/, Math.max(5000, Date.parse(published.endsAt) - Date.now()));
    await prepare(another, "110000");
    await enter(button(another, "Подтвердить"));
    await Promise.all([seller, b, another].map((p) => text(p, "Торги продлены ставкой")));
    await price(seller, "110 000,00");
    await available(another, "40 000,00");
    await available(b, "149 898,99");
    await fits(another);
    await text(seller, "Лот продан", 38000);
    await text(another, "Вы выиграли");
    await text(b, "Победил другой участник");
    await fits(another);
    await fits(b);
    await capture(b, "result");
    console.log("Торги продлены: A выиграл за 110 000,00, резерв Б освобождён");
    await b.goto("/auctions/" + second.id);
    await text(b, "Вы выиграли", Math.max(5000, Date.parse(second.endsAt) - Date.now() + 8000));
    await a.context().setOffline(false);
    await text(a, "Итоговая цена", 5000);
    await price(a, "101,01");
    assert.ok(signals.some(([event]) => event === "auction.changed"));
    assert.ok(signals.some(([event]) => event === "wallet.changed"));

    for (const [event, data] of signals) {
      assert.doesNotMatch(
        JSON.stringify(data),
        /availableMinor|heldMinor|buyerOrgId|bidderOrgId|actorId|csrfToken/i,
      );
      if (event === "wallet.changed")
        assert.deepEqual(Object.keys(data).sort(), ["eventId", "version"]);
    }

    assert.deepEqual(errors, []);
    console.log("LIVE-03: закрытие офлайн, итог после возврата сети, приватность сигналов");
    const phases = [];

    for (const { auctionId } of lots) {
      const path = "/api/v1/auctions/" + auctionId;
      const response = seller.waitForResponse((r) => r.url().endsWith(path));

      await seller.goto("/auctions/" + auctionId);
      const card = await (await response).json();

      assert.equal(card.isSeller, false);
      assert.equal(card.participation, null);
      phases.push(card.phase);
    }

    assert.deepEqual(phases, ["SOLD", "UNSOLD", "LIVE", "SCHEDULED"]);
    console.log("demo:catalog: отдельные компании, четыре состояния, две обработки worker");
    await verifySessionContext({ base, browser, round: createRound(), setOwner, fits });
    console.log("TF-CHECK tests/e2e/auction-round.mjs#fits");
  } catch (error) {
    mkdirSync("artifacts", { recursive: true });
    writeFileSync("artifacts/e2e-trace.json", JSON.stringify({ trace, errors }, null, 2));
    console.error("Хронология HTTP: artifacts/e2e-trace.json");
    throw error;
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
}
