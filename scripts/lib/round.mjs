import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

async function delivered(name, check) {
  const start = performance.now();

  do {
    if (await check()) return Math.round(performance.now() - start);
    await delay(350);
  } while (performance.now() - start < 30000);

  throw Error(`Нет подтверждения: ${name}`);
}

export async function browserRound(baseURL, session, auctionId) {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });

  try {
    const ctx = await browser.newContext({ baseURL, locale: "ru-RU" });
    const guest = await browser.newContext({ baseURL });
    const [name, value] = session.Cookie.split("=");

    await ctx.addCookies([{ name, value, url: baseURL, httpOnly: true }]);
    const url =
      "/market?" +
      new URLSearchParams({ org: session["X-Organization-Id"], q: "R740", sort: "newest" });

    assert(
      !(await (await guest.request.get(url)).text()).includes(auctionId),
      "Лот доступен гостю",
    );
    const page = await ctx.newPage();

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator(`a.listing[href*="${auctionId}"]`).first().waitFor({ timeout: 12000 });
  } finally {
    await browser.close();
  }
}

// Все изменения выполняет публичный API. Секреты и дамп тела ответа в отчёт не попадают.
export async function round(
  base,
  { accounts, auctionId, password },
  { analytics = false, engine = "postgres", beforeBids, afterBids } = {},
) {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{4,5}$/.test(base))
    throw Error("Нужен локальный адрес стенда");

  const request = async (path, session = {}, body, expected = 200, key = randomUUID()) => {
    const r = await fetch(`${base}/api/v1${path}`, {
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      method: body ? "POST" : "GET",
      headers: {
        ...session,
        ...(body
          ? { "Content-Type": "application/json", "Idempotency-Key": key, Origin: base }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (![expected].flat().includes(r.status)) {
      const error = await r.json().catch(() => null);
      throw Error(
        `${path}: ${r.status} ${String(error?.code ?? "")
          .replace(/[^A-Z0-9_]/g, "")
          .slice(0, 60)}`,
      );
    }

    return r;
  };

  const [seller, first, second] = await Promise.all(
    accounts.map(async ({ email, orgId }) => {
      const r = await request("/auth/login", {}, { email, password });

      return {
        Cookie: r.headers.get("set-cookie").split(";")[0],
        "X-CSRF-Token": (await r.json()).csrfToken,
        "X-Organization-Id": orgId,
      };
    }),
  );
  const get = async (path, session = first) => (await request(path, session)).json();
  const lot = `/auctions/${auctionId}`;

  await (await request(lot + "/publish", seller, { expectedVersion: 1 })).json();
  const context = { request, get, lot, seller, first, second, accounts, auctionId };

  await beforeBids?.(context);
  const key = randomUUID();
  const bid = () => request(lot + "/bids", first, { amountMinor: "10000000" }, 201, key);
  const placed = await (await bid()).json();

  assert.deepEqual(await (await bid()).json(), placed, "Повтор изменил квитанцию");
  await (await request(lot + "/bids", second, { amountMinor: "10500000" }, 201)).json();
  const current = await get(lot);

  assert.equal(current.bidCount, 2);
  assert.equal(current.amountMinor, "10500000");
  await afterBids?.(context, current);
  const source = engine === "opensearch" ? "opensearch" : "postgres";
  const [noticeMs, catalogMs, historyMs] = await Promise.all([
    delivered("Уведомление", async () => {
      const list = await get("/notifications?unread=true");

      return list.items.some((n) => n.kind === "OUTBID" && n.resourceId === auctionId);
    }),
    delivered("Поиск", async () => {
      const list = await get(
        `/auctions?q=${source === "opensearch" ? "R-740" : "R740"}&sort=newest&limit=100`,
      );

      return (
        list.source === source &&
        list.items.some(
          (x) =>
            x.id === auctionId && x.amountMinor === "10500000" && x.version === current.version,
        )
      );
    }),
    analytics
      ? delivered("История цен", async () => {
          const response = await request(
            "/analytics" + lot + "/price-history",
            seller,
            undefined,
            [200, 404],
          );

          // Проекция нового лота может ещё отсутствовать до обработки публикации.
          if (response.status === 404) {
            await response.body?.cancel();

            return false;
          }

          const history = await response.json();
          if (history.data.items.length < 2) return false;
          assert.deepEqual(
            history.data.items.map((i) => i.amountMinor),
            ["10000000", "10500000"],
          );

          return true;
        })
      : undefined,
  ]);

  await browserRound(base, first, auctionId);

  return { auctionId, source, version: current.version, noticeMs, catalogMs, historyMs };
}
