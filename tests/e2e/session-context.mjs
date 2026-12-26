import assert from 'node:assert/strict';

const api = '/api/v1';
const expected = 'x-expected-user-id';
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function post(context, path, data, status, headers = {}) {
  const response = await context.request.post(api + path, { data, headers });
  assert.equal(response.status(), status, path);
  return response.json();
}

async function cancelCsv(page, owner, other) {
  const downloads = [];
  page.on('download', (file) => downloads.push(file.suggestedFilename()));
  await page.goto(`/wallet?org=${owner.orgId}`);
  const csv = button(page, 'Скачать CSV');
  await csv.waitFor();
  // Транспорт возвращает запоздалый успешный ответ даже после отмены. Фиксируем
  // abort в самой вкладке: выгрузка документа тоже оборвала бы сетевой запрос.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).split('?')[0] !== location.origin + '/api/v1/wallet/entries.csv')
        return original(input, init);
      sessionStorage.setItem('csv-started', new Headers(init.headers).get('x-expected-user-id'));
      window.addEventListener('beforeunload', () =>
        sessionStorage.setItem('csv-navigation', 'yes'),
      );
      return new Promise((resolve) => {
        init.signal?.addEventListener(
          'abort',
          () => {
            if (!sessionStorage.getItem('csv-navigation'))
              sessionStorage.setItem('csv-aborted', 'yes');
            resolve(new Response('late', { headers: { 'Content-Type': 'text/csv' } }));
          },
          { once: true },
        );
      });
    };
  });
  await csv.click();
  await page.waitForFunction((id) => sessionStorage.getItem('csv-started') === id, owner.actorId);
  await page.getByRole('combobox', { name: 'Организация' }).selectOption(other);
  await page.waitForURL(`/market?org=${other}`);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('csv-aborted')), 'yes');
  assert.deepEqual(downloads, []);
}

async function revokeOnFocus({ page, owner, manager, companyId, origin, password, account }) {
  const session = await post(owner, '/auth/login', { email: account.email, password }, 200, origin);
  const headers = { ...origin, 'X-Organization-Id': companyId, 'X-CSRF-Token': session.csrfToken };
  const title = `Приватный черновик ${crypto.randomUUID()}`;
  const draft = await post(owner, '/auctions', { title, startsAt: 'now' }, 201, {
    ...headers,
    'Idempotency-Key': crypto.randomUUID(),
  });
  const path = `/auctions/${draft.id}/edit?org=${companyId}`;
  await page.goto(path);
  assert.equal(await page.getByLabel('Название').inputValue(), title);
  const revoked = await owner.request.delete(`${api}/members/${manager.id}`, { headers });
  assert.equal(revoked.status(), 200);
  const read = page.waitForResponse(api + '/organizations/mine');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const response = await read;
  assert.equal(response.request().headers()[expected], manager.id);
  assert.equal(response.request().headers()['x-organization-id'], companyId);
  await page.getByText('Организация недоступна.', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Название').count(), 0);
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(id), manager.id), null);
  assert.equal(page.url(), new URL(path, origin.Origin).href);
}

export async function verifySessionContext({ base, browser, round }) {
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const context = await browser.newContext({ baseURL: base, locale: 'ru-RU' });
  context.setDefaultTimeout(15000);
  const [b, a] = round.accounts;
  const origin = { Origin: base };
  try {
    const user = await post(
      context,
      '/auth/login',
      {
        email: a.email,
        password: round.password,
      },
      200,
      origin,
    );
    const auth = { ...origin, 'X-CSRF-Token': user.csrfToken };
    const company = await post(
      context,
      '/organizations',
      {
        name: `F6 ${round.auctionId.slice(0, 8)}`,
      },
      201,
      auth,
    );
    const org = { 'X-Organization-Id': company.id };
    const invitation = await post(
      context,
      '/invitations',
      { email: b.email, role: 'MANAGER' },
      201,
      { ...auth, ...org, 'Idempotency-Key': crypto.randomUUID() },
    );

    const second = await context.newPage();
    await second.goto('/login');
    const first = await context.newPage();
    await cancelCsv(first, a, company.id);
    await first.goto(`/notifications?org=${company.id}`);
    await first.getByText('Новых уведомлений нет').waitFor();
    assert.equal(await first.locator('header small').innerText(), user.displayName);

    // Вход напрямую, без BroadcastChannel: вкладка A обнаружит подмену только
    // по ответу guard на очередное чтение с общей cookie.
    const path = api + '/notifications';
    const nextRead = first.waitForResponse((response) => new URL(response.url()).pathname === path);
    await second.evaluate(
      async (body) => {
        const response = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!response.ok) throw Error(`login: ${response.status}`);
      },
      { email: b.email, password: round.password },
    );
    const current = await (await context.request.get(api + '/me')).json();
    assert.equal(current.id, b.actorId);
    await post(context, '/invitations/accept', { token: invitation.token }, 200, {
      ...origin,
      'X-CSRF-Token': current.csrfToken,
    });
    const allowed = await context.request.get(path, {
      headers: { ...org, [expected]: current.id },
    });
    assert.equal(allowed.status(), 200);
    const denied = await nextRead;
    assert.equal(denied.request().headers()[expected], a.actorId);
    assert.equal(denied.request().headers()['x-organization-id'], company.id);
    assert.equal(denied.status(), 401);
    await first.waitForURL('/login');
    assert.equal(await first.locator('header small').count(), 0);

    // Даже с действующим CSRF пользователя Б старый контекст не может менять данные.
    const headers = { ...org, ...origin, [expected]: a.actorId, 'X-CSRF-Token': current.csrfToken };
    const patch = await context.request.patch(`${path}/${crypto.randomUUID()}/read`, { headers });
    assert.equal(patch.status(), 401);
    const staleLogout = await context.request.post(api + '/auth/logout', { headers });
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
      });
    } finally {
      await owner.close();
    }
    for (const page of [first, second]) {
      await page.goto(`/market?org=${b.orgId}`);
      await page.waitForFunction((id) => sessionStorage.getItem(id) !== null, current.id);
    }
    const [logout] = await Promise.all([
      second.waitForResponse(api + '/auth/logout'),
      button(second, 'Выйти').click(),
    ]);
    assert.equal(logout.request().headers()[expected], current.id);
    assert.equal(logout.status(), 200);
    await Promise.all([first, second].map((page) => page.waitForURL('/login')));
    console.log(
      'F6: отмена CSV, смена пользователя, отзыв членства при фокусе, выход из двух вкладок',
    );
  } finally {
    await context.close();
  }
}
