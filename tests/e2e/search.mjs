import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { startWeb, bytes } from "./analytics.mjs";
import { sameDocument } from "./navigation.mjs";
import { setTimeout as delay } from "node:timers/promises";

export async function emptyNavigation({ page, ctx, org }, degraded) {
  const listings = page.locator("a.listing");
  const next = page.getByRole("link", { name: /Следующая страница/ });

  const list = async () => {
    await listings.first().waitFor();

    return listings.evaluateAll((nodes) =>
      nodes.map((a) => new URL(a.href).pathname.split("/").at(-1)),
    );
  };

  const expected = [];

  await page.goto(
    "/market?" +
      new URLSearchParams({ org, q: "  ", sort: "relevance", city: "Пермь", cursor: "obsolete" }),
  );
  await page.waitForURL(
    (u) =>
      u.searchParams.get("sort") === "ending_soon" &&
      !u.searchParams.has("cursor") &&
      !u.searchParams.has("q"),
  );
  await page.locator("header nav").waitFor();
  const verify = await sameDocument(page, true);

  for (let n = 0; n < 3; n++) {
    if (n) {
      const link = new URL(await next.getAttribute("href"), page.url());

      assert(link.searchParams.get("cursor"));
      assert.equal(link.searchParams.get("sort"), "ending_soon");
      await next.click();
      await page.waitForURL(link.href);
    }

    const url = new URL(page.url());

    assert.equal(url.searchParams.get("org"), org);
    assert.equal(url.searchParams.get("city"), "Пермь");
    const ids = await list();

    assert.equal(ids.length, 25);
    assert.equal(await page.getByText(/Упрощённый поиск/).count(), Number(degraded));
    const html = (await bytes(ctx, url.pathname + url.search, false)).replace(
      /<script\b[^>]*>[\s\S]*?<\/script>/gi,
      "",
    );
    const rendered = [...html.matchAll(/href="\/auctions\/([0-9a-f-]{36})/g)].map((m) => m[1]);

    assert.deepEqual(rendered, ids);
    expected.push(ids);
  }

  assert.equal(new Set(expected.flat()).size, 75);
  await page.goBack();
  await page.locator(`a.listing[href*="${expected[1][0]}"]`).waitFor();
  assert.deepEqual(await list(), expected[1]);
  await page.goForward();
  await page.locator(`a.listing[href*="${expected[2][0]}"]`).waitFor();
  assert.deepEqual(await list(), expected[2]);

  let sentEmptyQuery = false;

  const intermediate = (request) => {
    const url = new URL(request.url());

    if (url.pathname === "/market" && url.searchParams.has("q")) sentEmptyQuery = true;
  };

  page.on("request", intermediate);
  await page.locator("input[name=q]").fill("  ");
  await page.locator("select[name=sort]").selectOption("price_desc");
  await page.getByRole("button", { name: "Применить" }).click();
  await page.waitForURL(
    (u) =>
      u.searchParams.get("sort") === "price_desc" &&
      !u.searchParams.has("cursor") &&
      !u.searchParams.has("q"),
  );
  assert.equal((await list()).length, 25);
  page.off("request", intermediate);
  assert.equal(sentEmptyQuery, false, "Пустой поиск вызвал промежуточный запрос");
  await verify();
}

export async function continuationBrowser({ page, ctx, guest, org, link }, expire, os) {
  const initial = page.url();

  try {
    for (const mode of ["postgres", "opensearch"]) {
      process.env.CATALOG_ENGINE = mode;
      await emptyNavigation({ page, ctx, org }, false);
    }
  } finally {
    process.env.CATALOG_ENGINE = "opensearch";
  }

  await page.goto(initial);
  const held = Promise.withResolvers(),
    release = Promise.withResolvers(),
    settled = Promise.withResolvers();

  await page.route(
    (url) => url.pathname === "/market" && url.searchParams.get("q") === "T480",
    async (route) => {
      try {
        const response = await route.fetch();

        held.resolve(response.status());
        await release.promise;
        await route.fulfill({ response }).catch(() => {});
      } finally {
        settled.resolve();
      }
    },
    { times: 1 },
  );
  const input = page.locator("input[name=q]");

  await input.fill("T480");
  await page.keyboard.press("Enter");

  try {
    assert.equal(await Promise.race([held.promise, delay(10000, 0, { ref: false })]), 200);
    // Первое чтение задержано. Новый поиск из того же поля должен его опередить.
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("серверы");
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.searchParams.get("q") === "серверы");
    await page.locator(".listing h2").filter({ hasText: "Сервер R740, партия 1" }).waitFor();
  } finally {
    release.resolve();
  }

  await settled.promise;
  assert.equal(await input.inputValue(), "серверы");
  assert.equal(await page.locator(".listing h2").filter({ hasText: "T480" }).count(), 0);
  const next = page.getByRole("link", { name: /Следующая страница/ });
  const href = await next.getAttribute("href");

  assert(new URL(href, page.url()).searchParams.get("cursor"));
  await expire();
  await next.click();
  const restart = page.getByRole("link", { name: "Обновить список" });

  await restart.waitFor();
  assert.equal(await page.locator(".listing").count(), 0);
  const url = new URL(await restart.getAttribute("href"), page.url());

  assert.equal(url.searchParams.get("org"), org);
  assert.equal(url.searchParams.get("q"), "серверы");
  assert.equal(url.searchParams.get("sort"), "relevance");
  assert(!url.searchParams.has("cursor"));
  await restart.click();
  await page.locator(".listing h2").first().waitFor();
  os.manage("pause");

  try {
    await emptyNavigation({ page, ctx, org }, true);
    await page.goto(link("серверы"));
    await page.getByText(/Упрощённый поиск/).waitFor();
    await page.locator(".listing h2").first().waitFor();

    for (const rsc of [true, false]) {
      assert(!(await bytes(guest, link("R740"), rsc)).includes("Сервер R740"));
      assert(
        !(await bytes(ctx, link("R740", "00000000-1122-4122-8012-000000000002"), rsc)).includes(
          "Сервер R740",
        ),
      );
    }
  } finally {
    os.manage("unpause");
  }

  console.log("TF-CHECK tests/e2e/search.mjs#emptyNavigation");
  console.log("TF-CHECK tests/e2e/search.mjs#continuationBrowser");
}

export async function catalogBrowser(f, exercise) {
  const baseURL = process.env.ALLOWED_ORIGINS;
  const stop = await startWeb(baseURL, await f.app.getUrl());
  let browser;

  try {
    browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM_PATH ||
        execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    });
    const settings = { baseURL, locale: "ru-RU", timezoneId: "Asia/Yekaterinburg" };
    const ctx = await browser.newContext(settings),
      guest = await browser.newContext(settings);
    const [name, value] = f.sessionCookie(1).split("=");

    await ctx.addCookies([{ name, value, url: baseURL, httpOnly: true }]);
    const org = f.accounts[1].orgId;
    const link = (q, company = org) =>
      "/market?" + new URLSearchParams({ org: company, q, sort: "relevance" });

    for (const rsc of [false, true]) {
      const raw = await bytes(ctx, link("R740"), rsc);
      const markup = rsc ? raw : raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

      assert.match(markup, /Сервер R740, партия 1/);
      assert(!markup.includes("Сервер R740xd"));

      for (const [context, company] of [
        [guest, org],
        [ctx, f.accounts[0].orgId],
      ]) {
        const denied = await bytes(context, link("R740", company), rsc);

        assert(!denied.includes("Сервер R740") && !denied.includes("Крепление R740"));
      }
    }

    const page = await ctx.newPage();

    await page.goto(link("R740"));
    const sort = page.locator("select[name=sort]"),
      input = page.locator("input[name=q]");

    await page.locator(".listing h2").filter({ hasText: "Сервер R740, партия 1" }).waitFor();
    assert.equal(await sort.inputValue(), "relevance");
    await input.fill("");
    await page.waitForFunction(
      () => document.querySelector("select[name=sort]")?.value === "ending_soon",
    );
    assert(await sort.locator("[value=relevance]").isDisabled());
    await page.getByRole("button", { name: "Применить" }).click();
    // Форма сначала отправляет q=. Дождаться перехода на канонический
    // адрес и выдачи без фильтра, иначе редирект может обогнать «Назад».
    await page.waitForURL(
      (u) =>
        u.searchParams.get("sort") === "ending_soon" &&
        !u.searchParams.has("q") &&
        !u.searchParams.has("cursor") &&
        u.searchParams.get("org") === org,
    );
    await page.locator("a.listing").nth(24).waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await sort.inputValue(), "ending_soon");
    await page.goBack();
    await page.waitForURL(
      (u) =>
        u.searchParams.get("q") === "R740" &&
        u.searchParams.get("sort") === "relevance" &&
        u.searchParams.get("org") === org,
    );
    await page.locator(".listing h2").filter({ hasText: "Сервер R740, партия 1" }).waitFor();
    if (exercise) await exercise({ page, ctx, guest, org, link });
    console.log("SE-01 SE-05: HTML, RSC, browser, URL, sort reset, access OK");
    console.log("TF-CHECK tests/e2e/search.mjs#catalogBrowser");
  } finally {
    try {
      await browser?.close();
    } finally {
      await stop();
    }
  }
}
