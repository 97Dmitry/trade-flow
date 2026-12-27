import assert from "node:assert/strict";

export async function verifyDevSsr(origin, { accounts, password }, { lots }) {
  const { email, orgId, actorId } = accounts.find((account) => account.role === "a");
  const foreign = accounts.find((account) => account.role === "seller").orgId;
  const login = await fetch(`${origin}/api/v1/auth/login`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });

  assert.equal(login.status, 200);
  const { csrfToken } = await login.json();
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

  assert.ok(cookie && csrfToken, "Не получена сессия");

  // Третий лот активен сутки, первые два worker может закрыть во время компиляции Next.
  const { auctionId, title } = lots[2];

  for (const path of ["/market", `/auctions/${auctionId}`]) {
    const get = (org, headers) =>
      fetch(`${origin}${path}?org=${org}`, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(60000),
      });
    const response = await get(orgId, { cookie });

    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html/, path);
    // Одного совпадения в данных гидратации недостаточно.
    const html = (await response.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

    assert.match(html, /Учебные средства/, `Пометка в SSR ${path}`);
    const headings = html.matchAll(/<h[12]\b[^>]*>([^<]+)<\/h[12]>/gi);

    assert.ok(
      [...headings].some(([, text]) => text === title),
      `${path}: нет заголовка лота в SSR`,
    );

    if (path === "/market") {
      assert.ok(html.includes(`href="/auctions/${auctionId}?org=${orgId}"`), "Ссылка на лот");
    }

    // Повторяем запрос после успешного SSR, включая в проверку данные гидратации.
    for (const [who, org, headers] of [
      ["гость", orgId, {}],
      ["чужая компания", foreign, { cookie }],
    ]) {
      const denied = await get(org, headers);
      const label = `${path}: ${who}`;

      assert.ok([200, 303, 307, 308, 401, 403, 404].includes(denied.status), label);
      const raw = await denied.text();
      const forbidden = [
        ...lots.map((lot) => lot.title),
        "availableMinor",
        "heldMinor",
        "nextMinAmountMinor",
      ];
      if (!headers.cookie) forbidden.push(email, actorId, csrfToken);
      assert.ok(
        forbidden.every((value) => !raw.includes(value)),
        label,
      );
    }
  }
}
