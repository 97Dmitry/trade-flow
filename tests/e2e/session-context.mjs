import assert from "node:assert/strict";

const api = "/api/v1";
const expected = "x-expected-user-id";
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function post(context, path, data, status, headers = {}) {
  const response = await context.request.post(api + path, { data, headers });

  assert.equal(response.status(), status, path);

  return response.json();
}

async function cancelCsv(page, owner, other) {
  const downloads = [];

  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await page.goto(`/wallet?org=${owner.orgId}`);
  const csv = button(page, "Скачать CSV");

  await csv.waitFor();
  // Транспорт возвращает запоздалый успешный ответ даже после отмены. Фиксируем
  // abort в самой вкладке: выгрузка документа тоже оборвала бы сетевой запрос.
  await page.evaluate(() => {
    const original = window.fetch;

    window.fetch = (input, init) => {
      if (String(input).split("?")[0] !== location.origin + "/api/v1/wallet/entries.csv")
        return original(input, init);
      sessionStorage.setItem("csv-started", new Headers(init.headers).get("x-expected-user-id"));
      window.addEventListener("beforeunload", () =>
        sessionStorage.setItem("csv-navigation", "yes"),
      );

      return new Promise((resolve) => {
        init.signal?.addEventListener(
          "abort",
          () => {
            if (!sessionStorage.getItem("csv-navigation"))
              sessionStorage.setItem("csv-aborted", "yes");
            resolve(new Response("late", { headers: { "Content-Type": "text/csv" } }));
          },
          { once: true },
        );
      });
    };
  });
  await csv.click();
  await page.waitForFunction((id) => sessionStorage.getItem("csv-started") === id, owner.actorId);
  await page.getByRole("combobox", { name: "Организация" }).selectOption(other);
  await page.waitForURL(`/market?org=${other}`);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("csv-aborted")), "yes");
  assert.deepEqual(downloads, []);
}

async function verifyReportAccess({ owner, session, manager, companyId, setOwner, suffix, fits }) {
  const url = `/reports?org=${companyId}`;
  const market = `/market?org=${companyId}`;
  const first = await owner.newPage();
  const second = await owner.newPage();
  const visible = (page) => page.getByText("В резерве сейчас:", { exact: false });

  for (const page of [first, second]) {
    await page.goto(url);
    await visible(page).waitFor();
    await fits(page);
  }

  // Неизвестный 403 на уже открытом отчёте: интерфейс очищается до ответа о полномочиях.
  const permission = Promise.withResolvers();
  const started = Promise.withResolvers();

  await second.route("**/api/v1/reports/summary.csv*", (route) =>
    route.fulfill({ status: 403, json: { code: "UNKNOWN" } }),
  );
  await second.route("**/api/v1/organizations/mine*", async (route) => {
    started.resolve();
    await permission.promise;
    await route.continue();
  });
  await button(second, "Скачать CSV").click();
  await started.promise;
  await second.getByText("Проверяем доступ…").waitFor();
  assert.equal(await visible(second).count(), 0);
  permission.resolve();
  await second.getByText("Действие недоступно").waitFor();
  await second.unrouteAll({ behavior: "wait" });
  await second.getByRole("link", { name: "Перейти в каталог" }).click();
  await second.waitForURL(market);
  await second.goto(url);
  await visible(second).waitFor();
  const ids = { companyId, ownerId: session.id, managerId: manager.id, suffix };

  setOwner(ids);
  const denied = (page) => page.getByRole("heading", { name: "Недостаточно прав" });

  try {
    // Первая вкладка получает 403 на операции, соседняя обнаруживает смену по фокусу.
    const download = first.waitForResponse(
      (r) => new URL(r.url()).pathname === api + "/reports/summary.csv",
    );

    await button(first, "Скачать CSV").click();
    assert.equal((await download).status(), 403);
    await second.evaluate(() => window.dispatchEvent(new Event("focus")));

    for (const page of [first, second]) {
      await denied(page).waitFor();
      assert.equal(await visible(page).count(), 0);
      assert.equal(await page.evaluate((id) => sessionStorage.getItem(id), session.id), companyId);
    }

    const reads = [];

    first.on("request", (r) => {
      if (r.isNavigationRequest() || new URL(r.url()).pathname.startsWith(api + "/reports"))
        reads.push(new URL(r.url()).pathname);
    });
    await first.goto(url);
    await denied(first).waitFor();
    await first.getByRole("link", { name: "Перейти в каталог" }).click();
    await first.waitForURL(market);
    await first.getByRole("heading", { name: "Биржа лотов" }).waitFor();
    assert.deepEqual(reads, ["/reports", "/market"]);
    await first.goBack();
    await denied(first).waitFor();
    assert.equal(await visible(first).count(), 0);

    for (const path of ["/audit", "/auctions/new"]) {
      await first.goto(`${path}?org=${companyId}`);
      await denied(first).waitFor();
    }

    await first.goto(`/wallet?org=${companyId}`);
    await first.getByRole("heading", { name: "Кошелёк" }).waitFor();
    assert.equal(await button(first, "Скачать CSV").count(), 0);
    await fits(first);
    console.log("BASE-02 BASE-03: отказ TRADER без запроса отчёта, неизвестный 403, смена роли");
    console.log("TF-CHECK tests/e2e/session-context.mjs#verifyReportAccess");
  } finally {
    setOwner(ids, true);
    await first.close();
    await second.close();
  }
}

async function revokeOnFocus({
  page,
  owner,
  manager,
  companyId,
  origin,
  password,
  account,
  setOwner,
  suffix,
  fits,
}) {
  const session = await post(owner, "/auth/login", { email: account.email, password }, 200, origin);
  const headers = { ...origin, "X-Organization-Id": companyId, "X-CSRF-Token": session.csrfToken };

  await verifyReportAccess({ owner, session, manager, companyId, setOwner, suffix, fits });
  await page.goto(`/wallet?org=${companyId}`);
  await page.getByRole("heading", { name: "Недостаточно прав" }).waitFor();
  const title = `Приватный черновик ${crypto.randomUUID()}`;
  const draft = await post(owner, "/auctions", { title, startsAt: "now" }, 201, {
    ...headers,
    "Idempotency-Key": crypto.randomUUID(),
  });
  const path = `/auctions/${draft.id}/edit?org=${companyId}`;

  await page.goto(path);
  assert.equal(await page.getByLabel("Название").inputValue(), title);
  const revoked = await owner.request.delete(`${api}/members/${manager.id}`, { headers });

  assert.equal(revoked.status(), 200);
  const read = page.waitForResponse(api + "/organizations/mine");

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const response = await read;

  assert.equal(response.request().headers()[expected], manager.id);
  assert.equal(response.request().headers()["x-organization-id"], companyId);
  await page.getByText("Организация недоступна.", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Название").count(), 0);
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(id), manager.id), null);
  assert.equal(page.url(), new URL(path, origin.Origin).href);

  for (const rsc of [false, true]) {
    const answer = await page.context().request.get(path, { headers: rsc ? { RSC: "1" } : {} });

    assert.equal(answer.status(), 200);
    assert.match(answer.headers()["content-type"], rsc ? /^text\/x-component/ : /^text\/html/);
    assert.ok(!(await answer.text()).includes(title));
  }

  await page.goto(`/market?org=${account.orgId}`);
  await page.goBack();
  await page.getByText("Организация недоступна.", { exact: true }).waitFor();
  assert.ok(!(await page.content()).includes(title));
  console.log("TF-CHECK tests/e2e/session-context.mjs#revokeOnFocus");
}

export async function verifySessionContext({ base, browser, round, setOwner, fits }) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const context = await browser.newContext({ baseURL: base, locale: "ru-RU" });

  context.setDefaultTimeout(15000);
  const [b, a] = round.accounts;
  const origin = { Origin: base };

  try {
    const user = await post(
      context,
      "/auth/login",
      {
        email: a.email,
        password: round.password,
      },
      200,
      origin,
    );
    const auth = { ...origin, "X-CSRF-Token": user.csrfToken };
    const company = await post(
      context,
      "/organizations",
      {
        name: `F6 ${round.auctionId.slice(0, 8)}`,
      },
      201,
      auth,
    );
    const org = { "X-Organization-Id": company.id };
    const invitation = await post(
      context,
      "/invitations",
      { email: b.email, role: "MANAGER" },
      201,
      { ...auth, ...org, "Idempotency-Key": crypto.randomUUID() },
    );

    const second = await context.newPage();

    await second.goto("/login");
    const first = await context.newPage();

    await cancelCsv(first, a, company.id);
    await first.goto(`/notifications?org=${company.id}`);
    await first.getByText("Новых уведомлений нет").waitFor();
    assert.equal(await first.locator("header small").innerText(), user.displayName);
    const path = api + "/notifications";

    for (const trigger of ["visibilitychange", "online"]) {
      const refreshed = first.waitForResponse(
        (r) => new URL(r.url()).pathname === path && r.status() === 200,
        { timeout: 3500 },
      );

      if (trigger === "online") {
        await context.setOffline(true);
        await first.waitForFunction(() => !navigator.onLine);
        await context.setOffline(false);
      } else {
        await first.bringToFront();
        await first.evaluate(() =>
          document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
        );
      }

      assert.equal((await refreshed).request().headers()["x-organization-id"], company.id);
    }

    // Вход напрямую, без BroadcastChannel: вкладка A обнаружит подмену только
    // по ответу guard на очередное чтение с общей cookie.
    await second.evaluate(
      async (body) => {
        const response = await fetch("/api/v1/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw Error(`login: ${response.status}`);
      },
      { email: b.email, password: round.password },
    );
    const current = await (await context.request.get(api + "/me")).json();

    assert.equal(current.id, b.actorId);
    // Ответ на начатую до смены cookie сверку ещё может быть в пути.
    const nextRead = first.waitForRequest(
      (request) => request.method() === "GET" && new URL(request.url()).pathname === path,
    );

    await post(context, "/invitations/accept", { token: invitation.token }, 200, {
      ...origin,
      "X-CSRF-Token": current.csrfToken,
    });
    const allowed = await context.request.get(path, {
      headers: { ...org, [expected]: current.id },
    });

    assert.equal(allowed.status(), 200);
    const denied = await (await nextRead).response();

    assert.ok(denied, "Guard должен ответить на запрос с устаревшим контекстом");
    assert.equal(denied.request().headers()[expected], a.actorId);
    assert.equal(denied.request().headers()["x-organization-id"], company.id);
    assert.equal(denied.status(), 401);
    await first.waitForURL("/login");
    assert.equal(await first.locator("header small").count(), 0);

    // Даже с действующим CSRF пользователя Б старый контекст не может менять данные.
    const headers = { ...org, ...origin, [expected]: a.actorId, "X-CSRF-Token": current.csrfToken };
    const patch = await context.request.patch(`${path}/${crypto.randomUUID()}/read`, { headers });

    assert.equal(patch.status(), 401);
    const staleLogout = await context.request.post(api + "/auth/logout", { headers });

    assert.equal(staleLogout.status(), 401);

    const owner = await browser.newContext({ baseURL: base });

    try {
      await revokeOnFocus({
        page: first,
        owner,
        manager: current,
        companyId: company.id,
        origin,
        password: round.password,
        account: a,
        setOwner,
        suffix: round.auctionId.slice(0, 8),
        fits,
      });
    } finally {
      await owner.close();
    }

    for (const page of [first, second]) {
      await page.goto(`/market?org=${b.orgId}`);
      await page.waitForFunction((id) => sessionStorage.getItem(id) !== null, current.id);
    }

    const [logout] = await Promise.all([
      second.waitForResponse(api + "/auth/logout"),
      button(second, "Выйти").click(),
    ]);

    assert.equal(logout.request().headers()[expected], current.id);
    assert.equal(logout.status(), 200);
    await Promise.all([first, second].map((page) => page.waitForURL("/login")));
    console.log(
      "F6: отмена CSV, смена пользователя, отзыв членства при фокусе, выход из двух вкладок",
    );
    console.log("TF-CHECK tests/e2e/session-context.mjs#verifySessionContext");
  } finally {
    await context.close();
  }
}
