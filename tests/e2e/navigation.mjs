import assert from "node:assert/strict";

// Даже восстановление документа из кеша не должно скрыть промежуточную загрузку.
export async function sameDocument(page, menu = false) {
  const documents = [];

  const navigation = (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      documents.push(new URL(request.url()).pathname);
  };

  page.on("request", navigation);
  if (menu) await page.locator('header nav a[href^="/market?"]').waitFor();

  const origin = await page.evaluate((menu) => {
    if (menu) window.originalMenuLink = document.querySelector('header nav a[href^="/market?"]');

    return performance.timeOrigin;
  }, menu);

  return async () => {
    page.off("request", navigation);
    assert.deepEqual(documents, [], "Внутренний переход загрузил новый HTML-документ");
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin);
    if (menu)
      assert.ok(
        await page.evaluate(
          () =>
            window.originalMenuLink?.isConnected &&
            window.originalMenuLink === document.querySelector('header nav a[href^="/market?"]'),
        ),
        "Меню компании смонтировано повторно",
      );
  };
}

export async function guestNavigation(browser, baseURL) {
  const ctx = await browser.newContext({ baseURL });

  try {
    const page = await ctx.newPage();

    await page.goto("/login?next=%2Fmarket");
    await page.locator('a[href^="/register?next="]').waitFor();
    const verify = await sameDocument(page);

    await page.getByRole("link", { name: "Зарегистрироваться" }).click();
    await page.getByRole("heading", { name: "Регистрация" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("next"), "/market");
    await page.goBack();
    await page.getByRole("heading", { name: "Вход в TradeFlow" }).waitFor();
    await verify();
    console.log("UI-02: вход, регистрация и возврат в одном документе");
    console.log("TF-CHECK tests/e2e/navigation.mjs#guestNavigation");
  } finally {
    await ctx.close();
  }
}
