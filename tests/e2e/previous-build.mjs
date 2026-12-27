import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { serverResponse } from "./organization-context.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const chunk = (url) => /\/_next\/static\/chunks\/[^?]+\.js(?:\?|$)/.test(url);

async function privatePages(context, org, foreign) {
  assert(org && foreign && org !== foreign);

  for (const rsc of [false, true]) {
    for (const id of [org, foreign]) {
      const response = await serverResponse(context, `/audit?org=${id}`, rsc);

      assert.equal(response.status(), 200);
      assert.match(response.headers()["content-type"], rsc ? /^text\/x-component/ : /^text\/html/);
      assert.match(response.headers()["cache-control"], /private|no-store/);
      const raw = await response.text();
      const body = rsc ? raw : raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
      const allowed = rsc ? '"mode":"company"' : "Журнал действий";
      const rejected = rsc ? '"mode":"invalid"' : "Организация недоступна";

      assert.equal(body.includes(allowed), id === org);
      assert.equal(body.includes(rejected), id === foreign);
    }
  }

  const denied = await context.request.get("/api/v1/audit", {
    headers: { "X-Organization-Id": foreign },
  });

  assert.equal(denied.status(), 404);
  assert.equal((await denied.json()).code, "NOT_FOUND");
  const missing = await context.request.get("/_next/static/chunks/nonexistent.js");

  assert.equal(missing.status(), 404);
  assert.doesNotMatch(missing.headers()["content-type"] ?? "", /html/);
  assert.match(missing.headers()["cache-control"], /no-store/);
  assert(!/<html/i.test(await missing.text()));
}

// Контрольная вкладка узнаёт URL и байты до выпуска. Вторая имеет отдельный
// сетевой кеш и до переключения даже не запрашивает этот файл.
export async function deferredAudit(browser, baseURL, session, foreign) {
  const [name, value] = session.Cookie.split("=");
  const errors = [];

  async function open() {
    const context = await browser.newContext({ baseURL, serviceWorkers: "block" });

    await context.addCookies([{ name, value, url: baseURL, httpOnly: true }]);
    const page = await context.newPage();

    page.setDefaultTimeout(15000);
    const fetched = new Set();

    await page.route("**/_next/static/**", (route) => route.continue());
    page.on("request", (r) => fetched.add(r.url()));
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("console", (message) => {
      if (/ChunkLoadError|Loading chunk .* failed/.test(message.text()))
        errors.push("ChunkLoadError");
    });
    const res = await page.goto("/audit?org=" + session["X-Organization-Id"]);

    assert.equal(res.status(), 200);
    assert.match(res.headers()["cache-control"], /private|no-store/);
    const summary = page.locator("details.list-item summary").first();

    await summary.waitFor();

    return { context, page, summary, fetched };
  }

  const control = await open();

  await privatePages(control.context, session["X-Organization-Id"], foreign);
  const scripts = [];

  control.page.on("response", (r) => {
    if (chunk(r.url())) scripts.push(r);
  });
  await control.summary.click();
  const details = control.page.locator("details[open] pre");

  await details.waitFor();
  const build = await details.getAttribute("data-build");

  assert(build);
  const responses = await Promise.all(
    scripts.map(async (r) => ({ url: r.url(), bytes: await r.body() })),
  );
  const asset = responses.find((r) => r.bytes.includes("data-build"));

  assert(asset, "Детали не загрузили отдельный модуль");
  const sha = digest(asset.bytes);

  await control.context.close();

  const held = await open();

  assert(!held.fetched.has(asset.url), "Проверяемый чанк попал в кеш до переключения");

  return {
    url: asset.url,
    sha,
    build,
    async verify() {
      assert(!held.fetched.has(asset.url));
      const pending = held.page.waitForResponse((r) => r.url() === asset.url);

      await held.summary.click();
      const response = await pending;

      assert.equal(response.status(), 200);
      assert.match(response.headers()["content-type"], /javascript/);
      assert.match(response.headers()["cache-control"], /immutable/);
      assert((await response.headerValue("set-cookie")) === null);
      assert.equal(digest(await response.body()), sha);
      const result = held.page.locator("details[open] pre");

      await result.waitFor();
      assert.equal(await result.getAttribute("data-build"), build);
      assert.deepEqual(errors, []);
      await held.context.close();
    },
  };
}

export async function twoBuilds(base, session, forward, back, foreign) {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });

  try {
    const a = await deferredAudit(browser, base, session, foreign);

    await forward(a);
    const b = await deferredAudit(browser, base, session, foreign);

    assert.notEqual(a.build, b.build);
    assert.notEqual(a.url, b.url);
    assert.notEqual(a.sha, b.sha);
    await a.verify();
    await back(b);
    await b.verify();
    const restored = await deferredAudit(browser, base, session, foreign);

    assert.equal(restored.sha, a.sha);
    await restored.verify();
    console.log("Проверка вкладок A → B → A", JSON.stringify({ a: a.sha, b: b.sha }));
  } finally {
    await browser.close();
  }
}

export async function composeAssets(base, compose, { accounts, password }) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const { email, orgId } = accounts[0];
  const result = await fetch(base + "/api/v1/auth/login", {
    method: "POST",
    headers: { Origin: base, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(8000),
  });

  assert.equal(result.status, 200);
  const session = {
    Cookie: result.headers.get("set-cookie").split(";")[0],
    "X-Organization-Id": orgId,
  };

  function replace(...args) {
    compose("build", ...args, "web");
    compose("run", "--rm", "--no-deps", "web-assets");
    compose("up", "-d", "--no-deps", "--wait", "web");
    compose("exec", "-T", "proxy", "nginx", "-s", "reload");
  }

  await twoBuilds(
    base,
    session,
    () => replace("--build-arg", "WEB_BUILD=second"),
    () => replace(),
    accounts[1].orgId,
  );
  console.log("TF-CHECK tests/e2e/previous-build.mjs#composeAssets");
}
