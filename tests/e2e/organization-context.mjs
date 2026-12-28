import assert from "node:assert/strict";
import { sameDocument } from "./navigation.mjs";

const api = "/api/v1";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const selector = (page) => page.locator('select[aria-label="Организация"]');
const scoped = (path, id) => `${path}?org=${id}`;

async function localContext(browser, base) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const context = await browser.newContext({ baseURL: base, locale: "ru-RU" });

  context.setDefaultTimeout(12000);

  return context;
}

async function json(response, status = 200) {
  assert.equal(response.status(), status);

  return response.json();
}

async function selected(page, path, user, org) {
  await page.waitForURL(scoped(path, org));
  await selector(page).waitFor();
  assert.equal(await selector(page).inputValue(), org);
  await page.waitForFunction(([key, id]) => sessionStorage.getItem(key) === id, [user, org]);
}

async function createCompany(page, user) {
  const name = `Компания F6 ${user.slice(0, 8)}`;

  await page.getByLabel("Название", { exact: true }).fill(name);
  const [response] = await Promise.all([
    page.waitForResponse(api + "/organizations"),
    button(page, "Создать организацию").click(),
  ]);

  assert.equal(response.status(), 201);
  // Проверяем результат независимым чтением.
  const { items } = await json(await page.context().request.get(api + "/organizations/mine"));
  const matches = items.filter((item) => item.name === name);

  assert.equal(matches.length, 1);
  const [company] = matches;

  await selected(page, "/market", user, company.id);

  return company;
}

async function invitedSeller(context, seller, password, token, org) {
  const page = await context.newPage();
  let leaked = false;

  page.on("request", (request) => {
    if (request.url().split("#")[0].includes(token)) leaked = true;
  });

  // Ошибка Playwright при навигации может содержать URL с фрагментом.
  try {
    await page.goto("/invite#" + token);
    await page.locator('a[href^="/register"]').waitFor();
    assert.equal(new URL(page.url()).pathname, "/login");
    await page.getByLabel("Электронная почта").fill(seller.email);
    await page.getByLabel("Пароль").fill(password);
    await button(page, "Войти").click();
    await button(page, "Принять приглашение").waitFor();
    const url = new URL(page.url());

    assert.ok(url.pathname === "/invite" && !url.hash && !url.search.includes(token));
    const [accepted] = await Promise.all([
      page.waitForResponse(api + "/invitations/accept"),
      button(page, "Принять приглашение").click(),
    ]);

    assert.equal(accepted.status(), 200);
    const { items } = await json(await context.request.get(api + "/organizations/mine"));

    assert.ok(items.some((item) => item.id === org && item.role === "VIEWER"));
    await selected(page, "/market", seller.actorId, org);
    assert.ok(!leaked);
  } catch {
    throw new Error("F6: ошибка возврата через login, очистки фрагмента или принятия приглашения");
  }

  await page.close();
}

// Next может нормализовать RSC URL под заголовки запроса. Проверяем и
// конечный ответ, иначе вместо изоляции данных можно проверить пустой 307.
export async function serverResponse(context, target, rsc) {
  const options = { headers: rsc ? { RSC: "1" } : {}, maxRedirects: 0 };
  const response = await context.request.get(target, options);
  if (!rsc || response.status() !== 307) return response;

  const original = new URL(response.url());
  const location = new URL(response.headers().location, original);

  assert.ok(location.searchParams.has("_rsc"), "Отсутствует ключ варианта RSC");
  const normalized = new URL(location);

  normalized.searchParams.delete("_rsc");
  assert.equal(normalized.href, original.href);

  return context.request.get(location.href, options);
}

// Читаем исходные байты, включая встроенные Flight-данные. В ошибки не попадают тела.
export async function serverPages({ buyer, guest, org, foreign, lot, title, user }) {
  for (const path of ["/market", lot]) {
    for (const rsc of [false, true]) {
      const url = scoped(path, org);
      const response = await serverResponse(buyer, url, rsc);
      const label = `${rsc ? "RSC" : "HTML"} ${path}`;

      assert.equal(response.status(), 200, label);
      assert.match(response.headers()["content-type"], rsc ? /^text\/x-component/ : /^text\/html/);
      assert.match(response.headers()["cache-control"] ?? "", /no-store|private/, label);
      const raw = await response.text();
      const content = rsc ? raw : raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

      assert.ok(content.includes(title), `${label}: нет опубликованного лота`);
      assert.ok(content.includes("Учебные средства"), `${label}: нет учебной пометки`);

      for (const [who, context, target] of [
        ["гость", guest, url],
        ["чужая компания", buyer, scoped(path, foreign)],
        ["без контекста", buyer, path],
      ]) {
        const denied = await serverResponse(context, target, rsc);
        const hint = `${label}: ${who}`;

        assert.ok([200, 401, 403, 404].includes(denied.status()), hint);
        const body = await denied.text();
        const forbidden = [title, "availableMinor", "heldMinor", "nextMinAmountMinor"];
        if (context === guest) forbidden.push(user.email, user.id, user.csrfToken);
        assert.ok(
          forbidden.every((value) => !body.includes(value)),
          hint,
        );
      }
    }
  }
}

function initialReads(page, lot) {
  const reads = [];
  let subscription;

  page.on("websocket", (socket) => {
    let ack;

    socket.on("framesent", ({ payload }) => {
      const match = /^42(\d+)\["auction\.subscribe",(.+)\]$/.exec(String(payload));
      if (!match) return;
      ack = "43" + match[1];
      subscription = JSON.parse(match[2]);
    });
    socket.on("framereceived", ({ payload }) => {
      if (ack && payload === ack + '[{"ok":true}]') reads.push("ack");
    });
  });
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET" || !path.startsWith(api + "/")) return;

    const resource = path.slice(api.length);
    if (["/categories", "/auctions", lot, "/wallet"].includes(resource))
      reads.push([resource, request.headers()["x-organization-id"]]);
  });

  return (org) => {
    assert.equal(subscription?.auctionId, lot.split("/").pop());
    assert.equal(subscription.organizationId, org);
    assert.equal(reads[0], "ack");
    assert.deepEqual(reads.slice(1).sort(), [
      [lot, org],
      ["/wallet", org],
    ]);
  };
}

async function live(page, amount) {
  await page.getByText("В эфире").waitFor();
  await page.getByTestId("available").filter({ hasText: amount }).waitFor();
  assert.equal((await page.getByTestId("available").innerText()).replaceAll("\u00a0", " "), amount);
}

async function wallet(page, user, org, available, held) {
  const [response] = await Promise.all([
    page.waitForResponse(api + "/wallet"),
    page.getByRole("link", { name: "Кошелёк", exact: true }).click(),
  ]);

  await selected(page, "/wallet", user, org);
  assert.equal(response.request().headers()["x-organization-id"], org);
  const balance = await json(response);

  assert.equal(balance.availableMinor, available);
  assert.equal(balance.heldMinor, held);
  await page.getByRole("heading", { name: "Активные резервы" }).waitFor();
}

async function bids(first, second, lot, user, funded, empty) {
  await second.getByLabel("Ставка за всю партию").fill("100000");
  await second.getByText("Недостаточно доступных средств").waitFor();
  assert.ok(await button(second, "Сделать ставку").isDisabled());
  // UI блокирует отправку. Проверяем независимый отказ API из той же вкладки.
  const path = api + lot + "/bids";
  const [denied, result] = await Promise.all([
    second.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === path,
    ),
    second.evaluate(
      async ({ path, id, csrfToken }) => {
        const response = await fetch(path, {
          signal: AbortSignal.timeout(10_000),
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Organization-Id": sessionStorage.getItem(id),
            "X-CSRF-Token": csrfToken,
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ amountMinor: "10000000" }),
        });

        return { status: response.status, code: (await response.json()).code };
      },
      { path, id: user.id, csrfToken: user.csrfToken },
    ),
  ]);

  assert.equal(denied.request().headers()["x-organization-id"], empty);
  assert.deepEqual(result, { status: 422, code: "INSUFFICIENT_FUNDS" });

  await first.getByLabel("Ставка за всю партию").fill("100000");
  await button(first, "Сделать ставку").click();
  await first.getByRole("dialog", { name: "Подтвердите ставку" }).getByText(funded.name).waitFor();
  const [accepted] = await Promise.all([
    first.waitForResponse(path),
    button(first, "Подтвердить").click(),
  ]);

  assert.equal(accepted.request().headers()["x-organization-id"], funded.id);
  assert.equal(accepted.status(), 201);
  await first.getByText("Вы лидируете").waitFor();
  await second.getByText("История ставок · 1").waitFor();
  assert.equal(await second.getByText("Вы лидируете").count(), 0);
  await Promise.all([
    wallet(first, user.id, funded.id, "5000000", "10000000"),
    wallet(second, user.id, empty, "0", "0"),
  ]);
}

export async function verifyOrganizationContext({ base, browser, round }) {
  const [seller, a] = round.accounts;
  const lot = "/auctions/" + round.auctionId;
  const buyer = await localContext(browser, base);
  const owner = await localContext(browser, base);
  const guest = await localContext(browser, base);

  try {
    const user = await json(
      await buyer.request.post(api + "/auth/login", {
        headers: { Origin: base },
        data: { email: a.email, password: round.password },
      }),
    );

    assert.equal(user.id, a.actorId);
    const setup = await buyer.newPage();

    await setup.goto("/market");
    await selected(setup, "/market", user.id, a.orgId);
    await setup.goto("/organization/new");
    const empty = await createCompany(setup, user.id);

    await setup.close();
    const { items } = await json(await buyer.request.get(api + "/organizations/mine"));
    const funded = items.find((item) => item.id === a.orgId);

    assert.equal(funded?.role, "OWNER");
    assert.equal(items.find((item) => item.id === empty.id)?.role, "OWNER");

    const invitation = await json(
      await buyer.request.post(api + "/invitations", {
        headers: {
          Origin: base,
          "X-CSRF-Token": user.csrfToken,
          "X-Organization-Id": empty.id,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: { email: seller.email, role: "VIEWER" },
      }),
      201,
    );

    await invitedSeller(owner, seller, round.password, invitation.token, empty.id);
    const session = await json(await owner.request.get(api + "/me"));
    const headers = { "X-Organization-Id": seller.orgId };
    const draft = await json(await owner.request.get(api + lot, { headers }));

    assert.equal(draft.status, "DRAFT");
    const hidden = await buyer.request.get(scoped(lot, funded.id));

    assert.ok(!(await hidden.text()).includes(draft.title), "Раскрыт чужой черновик");
    const published = await json(
      await owner.request.post(api + lot + "/publish", {
        headers: {
          ...headers,
          Origin: base,
          "X-CSRF-Token": session.csrfToken,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: { expectedVersion: draft.version },
      }),
    );

    assert.equal(published.phase, "LIVE");
    await serverPages({
      buyer,
      guest,
      org: funded.id,
      foreign: seller.orgId,
      lot,
      title: published.title,
      user,
    });

    const first = await buyer.newPage();
    const second = await buyer.newPage();
    const check = initialReads(first, lot);

    await first.goto(scoped("/market", funded.id));
    await selected(first, "/market", user.id, funded.id);
    const firstNavigation = await sameDocument(first, true);

    await first
      .locator(`a[href="${scoped(lot, funded.id)}"]`)
      .filter({ hasText: published.title })
      .click();
    await selected(first, lot, user.id, funded.id);
    await live(first, "150 000,00 ₽");
    check(funded.id);

    await second.goto("/market");
    await second.getByRole("heading", { name: "Выберите организацию" }).waitFor();
    const secondNavigation = await sameDocument(second);

    assert.equal(await second.evaluate((id) => sessionStorage.getItem(id), user.id), null);
    await button(second, funded.name).click();
    await selected(second, "/market", user.id, funded.id);
    await selector(second).selectOption(empty.id);
    await selected(second, "/market", user.id, empty.id);
    await second.getByLabel("Поиск").fill("PowerEdge");
    await button(second, "Применить").click();
    await second.waitForURL((url) => url.searchParams.get("q") === "PowerEdge");
    assert.equal(new URL(second.url()).searchParams.get("org"), empty.id);
    await second.goBack();
    await selected(second, "/market", user.id, empty.id);
    await second.getByLabel("Поиск").waitFor();
    assert.equal(await second.getByLabel("Поиск").inputValue(), "");
    await secondNavigation();
    await second.goto(lot);
    await selected(second, lot, user.id, empty.id);
    await second.reload();
    await selected(second, lot, user.id, empty.id);
    await live(second, "0,00 ₽");
    await selected(first, lot, user.id, funded.id);
    await buyer.setOffline(true);
    await Promise.all([first, second].map((page) => page.getByText("Нет сети").first().waitFor()));
    await Promise.all([
      ...[first, second].map(async (page, index) => {
        const response = await page.waitForResponse(api + "/wallet");

        assert.equal(response.status(), 200);
        assert.equal(
          response.request().headers()["x-organization-id"],
          index ? empty.id : funded.id,
        );
      }),
      buyer.setOffline(false),
    ]);
    await Promise.all([live(first, "150 000,00 ₽"), live(second, "0,00 ₽")]);
    await selected(first, lot, user.id, funded.id);
    await selected(second, lot, user.id, empty.id);
    await bids(first, second, lot, user, funded, empty.id);
    await firstNavigation();
    console.log("TF-CHECK tests/e2e/organization-context.mjs#verifyOrganizationContext");
    console.log(
      "F6: HTML/RSC, приглашение, каталог без повторов, ACK → снимок, две вкладки, 422/201",
    );
  } finally {
    await Promise.all([buyer.close(), owner.close(), guest.close()]);
  }
}

// Отдельный бюджет: регистрация не выдаёт сессию, нужен ещё один login.
export async function verifyOrganizationOnboarding({ base, browser, round }) {
  const context = await localContext(browser, base);

  try {
    const page = await context.newPage();

    await page.goto("/register");
    await page.locator('a[href^="/login"]').waitFor();
    await page.getByLabel("Имя", { exact: true }).fill("Новый владелец");
    await page.getByLabel("Электронная почта").fill(`new-${round.auctionId}@example.invalid`);
    await page.getByLabel("Пароль").fill(round.password);
    await button(page, "Создать аккаунт").click();
    await page.waitForURL("/organization/new");
    const user = await json(await context.request.get(api + "/me"));
    const mine = api + "/organizations/mine";

    assert.equal((await json(await context.request.get(mine))).items.length, 0);
    const company = await createCompany(page, user.id);
    const { items } = await json(await context.request.get(mine));

    assert.equal(items.length, 1);
    assert.equal(items[0].id, company.id);
    assert.equal(items[0].role, "OWNER");
    await wallet(page, user.id, company.id, "0", "0");
    console.log("F6: регистрация без членства → первая компания OWNER с нулевым балансом");
  } finally {
    await context.close();
  }
}
