import assert from "node:assert/strict";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const reason = "Поставка перенесена на следующий месяц";
const cancelled = (page) => page.getByText("Причина отмены: " + reason, { exact: true });

async function copyDraft(page, path, org) {
  return page.evaluate(
    async ({ path, org }) => {
      const headers = { "X-Organization-Id": org };
      const signal = AbortSignal.timeout(8000);
      const session = await fetch("/api/v1/me", { signal });
      const draft = await fetch("/api/v1" + path, { headers, signal });
      if (!session.ok || !draft.ok) throw Error("Нет доступа к черновику");

      const {
        title,
        description,
        categoryId,
        city,
        quantity,
        unit,
        startMinor,
        stepMinor,
        durationSeconds,
      } = await draft.json();
      const result = await fetch("/api/v1/auctions", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
          "X-CSRF-Token": (await session.json()).csrfToken,
        },
        body: JSON.stringify({
          title,
          description,
          categoryId,
          city,
          quantity,
          unit,
          startMinor,
          stepMinor,
          durationSeconds,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (result.status !== 201) throw Error(`Создание черновика: ${result.status}`);

      return "/auctions/" + (await result.json()).id;
    },
    { path, org },
  );
}

async function confirm(page, name) {
  page.once("dialog", (dialog) => dialog.accept());
  await button(page, name).click();
}

async function changeReason(page, api) {
  const reasonInput = page.getByLabel("Причина отмены");
  const original = "Пересмотр состава партии";

  await reasonInput.fill(original);
  // Форма сама проверяет длину. Меняем только первый запрос на пути к API,
  // чтобы получить настоящий окончательный отказ без смены версии.
  await page.route(
    api,
    async (route) => {
      const response = await route.fetch({
        postData: { ...route.request().postDataJSON(), reason: "нет" },
        timeout: 8000,
      });

      await route.fulfill({ response });
    },
    { times: 1 },
  );
  const [rejected] = await Promise.all([
    page.waitForResponse(api),
    confirm(page, "Подтвердить отмену"),
  ]);

  assert.equal(rejected.status(), 400);
  assert.equal(rejected.request().postDataJSON().reason, original);
  assert.equal(await reasonInput.inputValue(), original);
  await reasonInput.fill(`  ${reason}  `);
  const key = rejected.request().headers()["idempotency-key"];

  assert.ok(key);

  return key;
}

// Удерживаем чтения карточки, чтобы сигнал из outbox не обновил форму до повтора.
async function loseResponse(page, api, operation, org, version, reload) {
  const publish = operation === "publish";
  const url = `${api}/${operation}`;
  const submit = publish ? "Опубликовать" : "Подтвердить отмену";
  const retry = button(page, publish ? "Проверить публикацию" : "Проверить отмену");
  let rejectedKey;

  if (publish) {
    // Ссылка появляется только после первой сверки; её нельзя задерживать.
    await page.getByRole("link", { name: "Редактировать черновик" }).waitFor();
  } else {
    await page.getByText("Отменить лот", { exact: true }).click();
    rejectedKey = await changeReason(page, url);
  }

  const reads = Promise.withResolvers();

  const pause = async (route) => {
    await reads.promise;
    // При отмене запроса самой карточкой Chromium уже завершил маршрут.
    if (!route.request().failure()) await route.continue();
  };

  const committed = Promise.withResolvers();
  const release = Promise.withResolvers();

  const drop = async (route) => {
    try {
      const result = await route.fetch({ timeout: 8000 });

      assert.equal(result.status(), 200);
      committed.resolve(await result.json());
      await release.promise;
    } catch (error) {
      committed.reject(error);
    }

    await route.abort("failed");
  };

  await page.route(api, pause);
  await page.route(url, drop, { times: 1 });
  let deferred = false;

  try {
    const [request, receipt] = await Promise.all([
      page.waitForRequest(url),
      committed.promise,
      confirm(page, submit),
    ]);

    assert.equal(receipt.id, api.split("/").at(-1));
    assert.equal(receipt.version, version + 1);
    assert.equal(receipt.status, publish ? "PUBLISHED" : "CANCELLED");
    const key = request.headers()["idempotency-key"];

    assert.ok(key && key !== rejectedKey);
    assert.equal(request.headers()["x-organization-id"], org);
    assert.deepEqual(request.postDataJSON(), {
      expectedVersion: version,
      ...(!publish && { reason }),
    });
    const fresh = button(page, submit);

    assert.ok(!(await fresh.isVisible()) || (await fresh.isDisabled()));
    release.resolve();
    await page.getByText("Ответ не получен. Проверьте результат исходного запроса.").waitFor();
    await retry.waitFor();
    assert.ok(!(await fresh.isVisible()) || (await fresh.isDisabled()));
    deferred = !reload;

    return async () => {
      try {
        if (reload) {
          await page.reload();
          assert.equal(new URL(page.url()).searchParams.get("org"), org);
          await cancelled(page).waitFor();
        }

        const [response] = await Promise.all([page.waitForResponse(url), retry.click()]);

        assert.equal(response.status(), 200);
        assert.equal(response.headers()["idempotency-replayed"], "true");
        const replay = response.request();

        assert.equal(replay.headers()["idempotency-key"], key);
        assert.equal(replay.headers()["x-organization-id"], org);
        assert.equal(replay.postData(), request.postData());
        assert.deepEqual(await response.json(), receipt);
      } finally {
        if (deferred) {
          reads.resolve();
          await page.unrouteAll({ behavior: "wait" });
        }
      }

      await retry.waitFor({ state: "hidden" });
      await page.getByText(publish ? "Публикация подтверждена" : "Отмена подтверждена").waitFor();
      if (reload || !publish) await cancelled(page).waitFor();
      else await page.getByText("Идут торги", { exact: true }).waitFor();
    };
  } finally {
    release.resolve();

    if (!deferred) {
      reads.resolve();
      await page.unrouteAll({ behavior: "wait" });
    }
  }
}

export async function verifySellerIntent({ seller, path, origin, inspect }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await seller.goto(origin + path);
  await seller.waitForURL((url) => url.pathname === path && url.searchParams.has("org"));
  await button(seller, "Опубликовать").waitFor();
  const org = new URL(seller.url()).searchParams.get("org");

  assert.match(org, /^[a-f\d-]{36}$/i);
  const second = await copyDraft(seller, path, org);

  for (const lot of [path, second]) {
    const reload = lot === second;
    const card = `${origin}${lot}?org=${org}`;
    const api = `${origin}/api/v1${lot}`;
    const id = lot.split("/").at(-1);

    await seller.goto(card);
    await button(seller, "Опубликовать").waitFor();
    const { version, status } = await inspect(id);

    assert.equal(status, "DRAFT");
    const publish = await loseResponse(seller, api, "publish", org, version, reload);
    if (!reload) await publish();

    const published = [version + 1, "PUBLISHED"];

    assert.deepEqual(await inspect(id), {
      status: "PUBLISHED",
      version: version + 1,
      audit: ["PUBLISH_AUCTION"],
      events: [published],
    });
    // Вторая вкладка отменяет лот до восстановления квитанции публикации в первой.
    const owner = reload ? await seller.context().newPage() : seller;

    try {
      if (reload) await owner.goto(card);

      const cancel = await loseResponse(owner, api, "cancel", org, version + 1, reload);

      await cancel();
      if (reload) await publish();
      assert.deepEqual(await inspect(id), {
        status: "CANCELLED",
        version: version + 2,
        audit: ["CANCEL_AUCTION", "PUBLISH_AUCTION"],
        events: [published, [version + 2, "CANCELLED"]],
      });
    } finally {
      if (reload) await owner.close();
    }
  }

  console.log(
    "F3: потеря ответов публикации и отмены, повтор до обновления и после reload, аудит и outbox",
  );
}
