import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { sameDocument } from "./navigation.mjs";

export async function startWeb(baseURL, api) {
  const port = new URL(baseURL).port;
  const web = spawn(
    "pnpm",
    ["--dir", "apps/web", "dev", "--hostname", "127.0.0.1", "--port", port],
    {
      stdio: ["ignore", "ignore", "inherit"],
      detached: true,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NEXT_TELEMETRY_DISABLED: "1",
        TRADEFLOW_MODE: "demo",
        API_BASE_URL: api,
        API_PORT: new URL(api).port,
        ANALYTICS_ENABLED: "true",
      },
    },
  );

  const stop = async () => {
    if (web.exitCode !== null || web.signalCode !== null) return;

    const end = once(web, "exit");

    process.kill(-web.pid, "SIGTERM");
    const timeout = setTimeout(() => {
      try {
        process.kill(-web.pid, "SIGKILL");
      } catch {}
    }, 10000);

    try {
      await end;
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    for (let i = 0; i < 100; i++) {
      if (web.exitCode !== null) throw Error("dev server exited");

      const r = await fetch(baseURL + "/api/v1/health/ready", {
        signal: AbortSignal.timeout(2500),
      }).catch(() => null);
      if (r?.ok && (await r.json()).redis === "connected") return stop;
      await delay(250);
    }

    throw Error("Web not ready");
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function bytes(context, path, rsc) {
  const response = await context.request.get(path, {
    headers: rsc ? { RSC: "1" } : {},
    timeout: 60000,
  });

  assert.equal(response.status(), 200);
  assert.match(response.headers()["content-type"], rsc ? /^text\/x-component/ : /^text\/html/);
  assert.match(response.headers()["cache-control"], /private|no-store/);

  return response.text();
}

async function seller(card, clean) {
  await card.getByText(clean ? "100,00 %" : "—", { exact: true }).waitFor();

  if (clean) {
    await card.getByText("Победы · 1 из 1", { exact: true }).waitFor();
    assert.doesNotMatch(await card.innerText(), /Недостаточно данных для расчёта доли/);
  } else {
    await card.getByText(/Недостаточно данных для расчёта доли/).waitFor();
    assert.doesNotMatch(await card.innerText(), /50,00 %/);
  }

  assert.match(await card.innerText(), /110\s000,00/);
}

export async function browser(f, revoke, integrity) {
  const baseURL = process.env.ALLOWED_ORIGINS;
  const { id: other } = await f.request(
    1,
    "/organizations",
    "POST",
    { name: "Второй филиал " + f.auctionId.slice(0, 8) },
    201,
  );
  const org = f.accounts[1].orgId;
  const day = new Date(f.start + 143000 + 5 * 3600000).toISOString().slice(0, 10);
  const start = Date.parse(day + "T00:00:00+05:00");
  const link = (id, date = day, since = start) =>
    "/reports/analytics?" +
    new URLSearchParams({
      org: id,
      from: date,
      to: date,
      start: new Date(since).toISOString(),
      end: new Date(since + 86400000).toISOString(),
    });
  const stop = await startWeb(baseURL, await f.app.getUrl());
  let browser;

  try {
    browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM_PATH ||
        execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    });
    const settings = { baseURL, timezoneId: "Asia/Yekaterinburg", locale: "ru-RU" };
    const ctx = await browser.newContext(settings),
      guest = await browser.newContext(settings);
    const [name, value] = f.sessionCookie(1).split("=");

    await ctx.addCookies([{ name, value, url: baseURL, httpOnly: true }]);

    for (const rsc of [false, true]) {
      const raw = await bytes(ctx, link(org), rsc);

      assert.ok(
        rsc
          ? raw.includes("11000000")
          : /110(?:&nbsp;|\s)000,00/.test(raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")),
        "Missing server report",
      );

      for (const [c, id] of [
        [ctx, other],
        [ctx, f.accounts[0].orgId],
        [guest, org],
      ]) {
        const body = await bytes(c, link(id), rsc);

        assert.ok(
          !body.includes("11000000") && !/110(?:&nbsp;|\s)000,00/.test(body),
          "Scope leak in first response",
        );
      }
    }

    const a = await ctx.newPage(),
      b = await ctx.newPage();
    const summary = (page) => page.getByTestId("analytics-summary");
    const hasSale = (page) =>
      summary(page)
        .getByText(/110\s000,00/)
        .waitFor();
    const empty = (page) =>
      summary(page)
        .getByText(/нет завершённых сделок/)
        .waitFor();

    await Promise.all([a.goto(link(org)), b.goto(link(other))]);
    await Promise.all([hasSale(a), empty(b)]);
    await a.waitForFunction((id) => Object.values(sessionStorage).includes(id), org);
    const documents = [];

    const count = (request) => {
      if (request.isNavigationRequest() && request.frame() === a.mainFrame())
        documents.push(new URL(request.url()).pathname);
    };

    a.on("request", count);
    await a.goto("/reports/analytics");
    await a.waitForURL((u) => u.searchParams.get("org") === org && u.searchParams.has("end"));
    await summary(a).waitFor();
    a.off("request", count);
    assert.deepEqual(documents, ["/reports/analytics"]);
    const verify = await sameDocument(a, true);
    const menu = a.getByRole("navigation");

    await menu.getByRole("link", { name: "Торги", exact: true }).click();
    await a.getByRole("heading", { name: "Биржа лотов" }).waitFor();
    const catalog = a.url();

    await menu.getByRole("link", { name: "Аналитика" }).click();
    await summary(a).waitFor();
    const range = new URL(a.url()).searchParams;

    assert.equal(range.get("org"), org);
    assert.equal(Date.parse(range.get("end")) - Date.parse(range.get("start")), 30 * 86400000);
    assert.equal(range.get("start"), new Date(range.get("from") + "T00:00:00+05:00").toISOString());
    await a.goBack();
    await a.waitForURL(catalog);
    await a.getByRole("heading", { name: "Биржа лотов" }).waitFor();
    await a.goForward();
    await summary(a).waitFor();
    await a.getByLabel("С даты").fill(day);
    await a.getByLabel("По дату включительно").fill(day);
    await a.getByRole("button", { name: "Применить" }).click();
    await a.waitForURL((u) => u.searchParams.get("start") === new Date(start).toISOString());
    await hasSale(a);
    await a.getByLabel("Шаг").selectOption("month");
    await a.getByRole("button", { name: "Показать оборот" }).click();
    await a.waitForURL((u) => u.searchParams.get("bucket") === "month");
    await a.getByRole("columnheader", { name: "Месяц" }).waitFor();
    await a.getByText("Активность", { exact: true }).waitFor();
    await a.getByText("Средняя цена", { exact: false }).waitFor();
    await a.getByLabel("Номер лота").fill(f.auctionId);
    await a.getByLabel("Номер лота").press("Enter");
    await a.getByRole("region", { name: "Цены лота" }).waitFor();
    assert.equal(new URL(a.url()).hash, "#history");
    assert.equal(new URL(a.url()).searchParams.get("bucket"), "month");

    for (const width of [390, 768, 1440]) {
      await a.setViewportSize({ width, height: 900 });
      assert.ok(
        await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        "Report overflows viewport " + width,
      );
    }

    mkdirSync("artifacts/screens", { recursive: true });
    await a.screenshot({
      path: "artifacts/screens/analytics.png",
      fullPage: true,
      animations: "disabled",
    });
    await a.getByRole("link", { name: "Оперативная сводка" }).click();
    await a.getByText(/В резерве сейчас/).waitFor();
    await a.goBack();
    await hasSale(a);
    await a.goForward();
    await a.getByText(/В резерве сейчас/).waitFor();
    await a.goBack();
    await hasSale(a);
    // Итоги приходят с SSR; запрос истории завершится только после гидрации и подписки.
    await a.getByRole("region", { name: "Цены лота" }).waitFor();
    await verify();
    await a.bringToFront();
    // Hold the old company's HTTP response until the new selection has taken effect.
    const delayed = Promise.withResolvers(),
      release = Promise.withResolvers();

    await a.route(
      "**/api/v1/analytics/summary?*",
      async (route) => {
        const response = await route.fetch();

        delayed.resolve(response.status());
        await release.promise;
        await route.fulfill({ response }).catch(() => {});
      },
      { times: 1 },
    );
    await a.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    assert.equal(await Promise.race([delayed.promise, delay(10000, 0, { ref: false })]), 200);
    await a.getByRole("combobox", { name: "Организация", exact: true }).selectOption(other);
    await a.waitForURL((url) => url.searchParams.get("org") === other);
    release.resolve();
    await a.goto(link(other));
    await empty(a);
    await empty(b);
    assert.ok(!/110\s000,00/.test(await a.locator("main").innerText()));
    await a.goto(link(org));
    await hasSale(a);
    await integrity({
      async seller(clean) {
        await a.goto(link(org, "2025-01-16", Date.parse("2025-01-16T00:00:00+05:00")));
        await seller(summary(a), clean);
        await empty(b);
        if (clean) console.log("TF-CHECK tests/e2e/analytics.mjs#seller");
      },
      async outside() {
        await a.reload();
        const card = summary(a);

        await card.getByText("100,00 %", { exact: true }).waitFor();
        await card.getByText(/В аналитике есть пропуски/).waitFor();
        assert.doesNotMatch(
          await card.innerText(),
          /за период неполны|Недостаточно данных для расчёта доли/,
        );
      },
      async convergence(complete) {
        await a.reload();
        await summary(a)
          .getByText(/220\s000,00/)
          .waitFor();
        await summary(a)
          .getByText(complete ? "100,00 %" : "—", { exact: true })
          .waitFor();

        if (complete) {
          assert.doesNotMatch(await summary(a).innerText(), /В аналитике есть пропуски/);
        } else {
          await summary(a)
            .getByText(/Недостаточно данных для расчёта доли/)
            .waitFor();
          assert.doesNotMatch(await summary(a).innerText(), /2 из 1|200,00 %/);
        }
      },
      async rates() {
        for (const [who, label, value] of [
          [1, "Победы · 2 из 3", "66,67 %"],
          [2, "Победы · 1 из 3", "33,33 %"],
          [0, "Доля побед", "—"],
        ]) {
          const context = await browser.newContext(settings);

          try {
            const [name, cookie] = f.sessionCookie(who).split("=");

            await context.addCookies([{ name, value: cookie, url: baseURL, httpOnly: true }]);
            const page = await context.newPage();

            await page.goto(link(f.accounts[who].orgId));
            const card = summary(page);

            await card.getByText(label, { exact: true }).waitFor();
            await card.getByText(value, { exact: true }).waitFor();
            assert.doesNotMatch(
              await card.innerText(),
              /В аналитике есть пропуски|Недостаточно данных для расчёта доли/,
            );
            if (!who) await card.getByText(/Нет участия в проданных лотах/).waitFor();
          } finally {
            await context.close();
          }
        }
      },
    });
    // У второй страницы копия отчёта есть только в истории. Отзыв роли
    // не должен даже на один кадр вернуть её в DOM при переходе назад.
    const history = await ctx.newPage();

    await history.goto(link(org));
    await summary(history).waitFor();
    await history.getByRole("navigation").getByRole("link", { name: "Торги", exact: true }).click();
    await history.getByRole("heading", { name: "Биржа лотов" }).waitFor();
    const back = await sameDocument(history);

    await history.evaluate(() => {
      window.restoredReport = false;
      new MutationObserver((entries) => {
        for (const entry of entries) {
          for (const node of entry.addedNodes) {
            const report = '[data-testid="analytics-summary"]';

            if (node.matches?.(report) || node.querySelector?.(report))
              window.restoredReport = true;
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await revoke();
    await history.goBack();
    await history.getByText("Недостаточно прав", { exact: true }).waitFor();
    assert.equal(await history.evaluate(() => window.restoredReport), false);
    await back();
    await a.evaluate(() => window.dispatchEvent(new Event("focus")));
    await a.getByText("Недостаточно прав", { exact: true }).waitFor();
    assert.equal(await summary(a).count(), 0);
    await empty(b);
    for (const rsc of [false, true])
      assert.ok(!(await bytes(ctx, link(org), rsc)).includes("11000000"));
    console.log(
      "AN-07: isolated tabs, HTML, RSC, delayed response, calendar, Back/Forward, revoked OWNER",
    );
    console.log("TF-CHECK tests/e2e/analytics.mjs#browser");
  } finally {
    await browser?.close();
    await stop();
  }
}
