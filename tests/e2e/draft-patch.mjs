import assert from "node:assert/strict";

const button = (page, name) => page.getByRole("button", { name, exact: true });

export async function verifyDraftPatch({ seller, path, origin }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await seller.goto(origin + path);
  await seller.waitForURL((url) => url.pathname === path && url.searchParams.has("org"));
  const edit = seller.getByRole("link", { name: "Редактировать черновик" });

  await edit.waitFor();
  const org = new URL(seller.url()).searchParams.get("org");

  assert.match(org, /^[a-f\d-]{36}$/i);
  const card = `${origin}${path}?org=${org}`;
  const editor = `${origin}${path}/edit?org=${org}`;
  const api = `${origin}/api/v1${path}`;

  async function snapshot() {
    const response = await seller.request.get(api, { headers: { "X-Organization-Id": org } });

    assert.equal(response.status(), 200);

    return response.json();
  }

  async function save(page, expected, status = 200) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === api && r.request().method() === "PATCH"),
      button(page, "Сохранить черновик").click(),
    ]);

    assert.equal(response.request().headers()["x-organization-id"], org);
    assert.deepEqual(response.request().postDataJSON(), expected);
    assert.equal(response.status(), status);
    if (status === 200) await page.waitForURL(card);
    else assert.equal((await response.json()).code, "VERSION_CONFLICT");
  }

  async function publish(status) {
    seller.once("dialog", (dialog) => dialog.accept());
    const [response] = await Promise.all([
      seller.waitForResponse(api + "/publish"),
      button(seller, "Опубликовать").click(),
    ]);

    assert.equal(response.status(), status);

    return response.json();
  }

  const before = await snapshot();

  assert.equal(before.status, "DRAFT");
  const labels = {
    description: "Описание",
    city: "Город",
    categoryId: "Категория",
    quantity: "Количество",
  };
  const cleared = { description: null, city: null, categoryId: null, quantity: null };
  const title = "Партия серверов со склада продавца";
  const other = await seller.context().newPage();

  try {
    await edit.click();
    await seller.waitForURL(editor);
    await other.goto(editor);
    await other.getByLabel("Название").fill(title);

    for (const [field, label] of Object.entries(labels)) {
      const input = seller.getByLabel(label);

      assert.ok(before[field]);
      assert.equal(await input.inputValue(), String(before[field]));
      if (field === "categoryId") await input.selectOption("");
      else await input.fill("");
    }

    await save(seller, { expectedVersion: before.version, ...cleared });
    await save(other, { expectedVersion: before.version, title }, 409);
    await button(other, "Перечитать данные").click();
    await button(other, "Использовать мой ввод").waitFor();
    assert.equal(await other.getByLabel("Название").inputValue(), title);
    assert.equal((await snapshot()).title, before.title);
    await button(other, "Использовать мой ввод").click();
    await save(other, { expectedVersion: before.version + 1, title });
  } finally {
    await other.close();
  }

  await seller.reload();
  await edit.waitFor();
  const partial = await snapshot();

  assert.equal(partial.title, title);
  assert.equal(partial.version, before.version + 2);
  for (const field of Object.keys(cleared)) assert.equal(partial[field], null);
  for (const field of ["unit", "startMinor", "stepMinor", "durationSeconds", "startsAt"])
    assert.equal(partial[field], before[field]);
  assert.equal((await publish(409)).code, "INVALID_TRANSITION");
  const rejected = await snapshot();

  assert.equal(rejected.status, "DRAFT");
  assert.equal(rejected.version, partial.version);

  await edit.click();
  await seller.waitForURL(editor);
  const restored = {};

  for (const [field, label] of Object.entries(labels)) {
    const input = seller.getByLabel(label);

    assert.equal(await input.inputValue(), "");
    restored[field] = before[field];
    if (field === "categoryId") await input.selectOption(before[field]);
    else await input.fill(String(before[field]));
  }

  await save(seller, { expectedVersion: partial.version, ...restored });
  assert.equal((await publish(200)).status, "PUBLISHED");
  await seller.getByText("Идут торги", { exact: true }).waitFor();
  const published = await snapshot();

  assert.equal(published.version, partial.version + 2);
  assert.equal(published.status, "PUBLISHED");
  for (const field of Object.keys(restored)) assert.equal(published[field], before[field]);
  assert.equal(published.title, partial.title);
  assert.equal(seller.url(), card);
  console.log("F5 LOT-01: PATCH null, конфликт двух редакторов, отказ и публикация после правки");
}
