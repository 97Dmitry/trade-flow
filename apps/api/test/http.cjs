require('./integration/setup');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { writeSync } = require('node:fs');
const { io } = require('../../web/node_modules/socket.io-client');
const { createApp } = require('../dist/src/main');
const { AppDataSource: db } = require('../dist/src/data-source');
const origin = process.env.ALLOWED_ORIGINS;
const secret = (value) => writeSync(3, `${value}\n`);

async function run() {
  const app = await createApp();
  const sockets = [];
  try {
    const registered = new Set();
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRoute', (route) => {
        for (const method of [route.method].flat()) {
          if (!['HEAD', 'OPTIONS'].includes(method))
            registered.add(`${method} ${route.url.replace(/^\/api\/v1/, '')}`);
        }
      });
    await app.listen(0, '127.0.0.1');
    const paths = require('../../../libs/contracts/openapi.json').paths;
    const documented = Object.entries(paths).flatMap(([path, operations]) =>
      Object.keys(operations).map(
        (method) => `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`,
      ),
    );
    const policy = new Set(Object.keys(require('../dist/src/route-access').routeAccess));
    assert.deepEqual(registered, policy, 'Каждый маршрут должен иметь явную политику доступа');
    assert.deepEqual(
      policy,
      new Set([...documented, 'GET /metrics']),
      'Реестр HTTP API отличается от OpenAPI',
    );
    const url = await app.getUrl();
    async function request(method, path, body, headers = {}, expected = 200) {
      const res = await fetch(url + '/api/v1' + path, {
        method,
        headers: { origin, ...(body && { 'content-type': 'application/json' }), ...headers },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (expected)
        assert.equal(
          res.status,
          expected,
          `${method} ${path}: ${res.status} ${data.code ?? ''} ${data.message ?? ''}`,
        );
      require('./contract.cjs').verify(method, path, res.status, data);
      return { data, headers: res.headers, status: res.status };
    }
    const post = (...args) => request('POST', ...args);
    const get = (path, h, status) => request('GET', path, undefined, h, status);
    async function login(name) {
      const email = `${name}@example.test`,
        password = randomUUID();
      secret(password);
      await post('/auth/register', { displayName: name, email, password }, {}, 201);
      const { data, headers } = await post('/auth/login', { email, password });
      const cookie = headers.get('set-cookie');
      assert.match(cookie, /HttpOnly; SameSite=Lax; Max-Age=43200/);
      const h = { cookie: cookie.split(';')[0], 'x-csrf-token': data.csrfToken };
      secret(h.cookie.split('=')[1]);
      secret(data.csrfToken);
      assert.equal((await get('/me', h)).data.csrfToken, data.csrfToken);
      return { h, email, id: data.id };
    }
    await post('/auth/login', {}, { origin: 'https://untrusted.invalid' }, 403);
    const owner = await login('seller'),
      guest = await login('guest'),
      other = await login('other');
    const name = 'Test organization';
    await post('/organizations', { name }, { cookie: owner.h.cookie }, 403);
    const { data: org } = await post('/organizations', { name }, owner.h, 201);
    const context = { 'x-organization-id': org.id };
    const admin = { ...owner.h, ...context },
      member = { ...guest.h, ...context };
    for (const path of ['/wallet/entries', '/wallet/entries.csv', '/wallet', '/members']) {
      const result = await get(path, member, 404);
      assert.doesNotMatch(
        JSON.stringify(result.data),
        /availableMinor|transactionId|seller@example|Test organization/,
      );
    }
    await get('/metrics', admin, 404);
    const [{ id: categoryId }] = await db.query('SELECT id FROM categories LIMIT 1');
    const draft = {
      title: 'Private draft',
      description: 'Integration test auction',
      categoryId,
      city: 'Москва',
      quantity: 1,
      unit: 'шт',
      startMinor: '100',
      stepMinor: '10',
      durationSeconds: 120,
    };
    const key = { 'idempotency-key': randomUUID() };
    assert.equal((await post('/auctions', draft, admin, 400)).data.code, 'MISSING_IDEMPOTENCY_KEY');
    await post('/auctions', draft, { ...admin, 'idempotency-key': 'wrong' }, 400);
    const { data: lot } = await post('/auctions', draft, { ...admin, ...key }, 201);
    await get('/auctions/' + lot.id, admin);
    await get('/auctions?limit=1.2', admin, 400);
    await get('/categories', admin);
    const replay = await post(
      '/auctions',
      Object.fromEntries(Object.entries(draft).reverse()),
      { ...admin, ...key },
      201,
    );
    assert.equal(replay.headers.get('idempotency-replayed'), 'true');
    assert.deepEqual(replay.data, lot);
    const stale = { 'idempotency-key': randomUUID(), ...admin };
    const publish = `/auctions/${lot.id}/publish`;
    const rejected = await post(publish, { expectedVersion: 8 }, stale, 409);
    assert.equal(rejected.data.code, 'VERSION_CONFLICT');
    const again = await post(publish, { expectedVersion: 8 }, stale, 409);
    assert.equal(again.headers.get('idempotency-replayed'), 'true');
    assert.deepEqual(again.data, rejected.data);
    const hidden = await get('/auctions/' + lot.id, member, 404);
    assert.doesNotMatch(JSON.stringify(hidden.data), /Private draft|Integration test auction/);
    const connect = (origin) => {
      const socket = io(url, {
        forceNew: true,
        transports: ['websocket'],
        extraHeaders: { origin, cookie: guest.h.cookie },
        reconnection: false,
      });
      sockets.push(socket);
      return socket;
    };
    const outsider = connect(origin);
    await once(outsider, 'connect', { signal: AbortSignal.timeout(3000) });
    assert.equal(
      (await outsider.timeout(3000).emitWithAck('org.subscribe', { organizationId: org.id })).ok,
      false,
    );
    assert.equal(
      (
        await outsider
          .timeout(3000)
          .emitWithAck('auction.subscribe', { organizationId: org.id, auctionId: lot.id })
      ).ok,
      false,
    );
    outsider.close();
    console.log('AUTH-01: чужая выписка, кошелёк, черновик и приватная подписка недоступны');
    const invite = await post(
      '/invitations',
      { email: guest.email, role: 'TRADER' },
      { ...admin, 'idempotency-key': randomUUID() },
      201,
    );
    const { token } = invite.data;
    secret(token);
    const pending = (await get('/invitations', admin)).data;
    assert.equal(pending.items.length, 1);
    assert.equal(pending.items[0].email, guest.email);
    assert.ok(!JSON.stringify(pending).includes(token));
    assert.equal(
      (
        await db.query(`SELECT 1 FROM idempotency_keys WHERE result_json::text LIKE $1`, [
          '%' + token + '%',
        ])
      ).length,
      0,
    );
    await post('/invitations/accept', { token }, other.h, 404);
    const attempts = await Promise.all(
      [1, 2].map(() => post('/invitations/accept', { token }, guest.h, null)),
    );
    assert.deepEqual(attempts.map((a) => a.status).sort(), [200, 404]);
    assert.deepEqual((await get('/invitations', admin)).data.items, []);
    await get('/invitations', member, 403);
    await get('/wallet', member);
    for (const path of [
      '/members',
      '/organizations/mine',
      '/me/auctions',
      '/me/participations',
      '/wallet/holds',
      '/wallet/entries',
      '/audit',
      '/notifications',
      '/reports/summary',
    ])
      await get(path, admin);
    await get('/audit?cursor=bad', admin, 400);
    assert.deepEqual((await get('/me/auctions', member)).data.items, []);
    await get('/wallet/entries', member, 403);
    await get('/members', member, 403);
    await get('/auctions/' + lot.id, member, 404);
    await once(connect('https://untrusted.invalid'), 'connect_error', {
      signal: AbortSignal.timeout(3000),
    });
    const socket = connect(origin);
    await once(socket, 'connect', { signal: AbortSignal.timeout(3000) });
    assert.ok(
      (await socket.timeout(3000).emitWithAck('org.subscribe', { organizationId: org.id })).ok,
    );
    assert.equal(
      (
        await socket
          .timeout(3000)
          .emitWithAck('auction.subscribe', { organizationId: org.id, auctionId: lot.id })
      ).ok,
      false,
    );
    await post(publish, { expectedVersion: 1 }, { ...admin, 'idempotency-key': randomUUID() });
    const path = '/members/' + guest.id;
    for (const role of ['VIEWER', 'MANAGER']) {
      await request('PATCH', path, { role }, admin);
      await get('/wallet', member, 403);
      if (role === 'VIEWER') await post('/auctions', draft, { ...member, ...key }, 403);
      await post(`/auctions/${lot.id}/bids`, { amountMinor: '100' }, { ...member, ...key }, 403);
    }
    const second = (await post('/organizations', { name: 'Second company' }, other.h, 201)).data;
    const secondInvite = await post(
      '/invitations',
      { email: guest.email, role: 'TRADER' },
      { ...other.h, 'x-organization-id': second.id },
      201,
    );
    secret(secondInvite.data.token);
    await post('/invitations/accept', { token: secondInvite.data.token }, guest.h);
    const anotherTab = connect(origin);
    await once(anotherTab, 'connect', { signal: AbortSignal.timeout(3000) });
    assert.ok(
      (await anotherTab.timeout(3000).emitWithAck('org.subscribe', { organizationId: second.id }))
        .ok,
    );
    const denied = await post(
      `/auctions/${lot.id}/bids`,
      { amountMinor: '100' },
      { ...guest.h, 'x-organization-id': second.id, ...key },
      403,
    );
    assert.equal(denied.data.code, 'OWN_AUCTION');
    assert.deepEqual(await db.query('SELECT id FROM journal_transactions'), []);
    assert.deepEqual(await db.query('SELECT id FROM bids WHERE auction_id=$1', [lot.id]), []);
    console.log(
      'AUTH-03: ставки VIEWER, MANAGER и сотрудника продавца через TRADER другой компании запрещены',
    );
    await post(
      `/auctions/${lot.id}/cancel`,
      { expectedVersion: 2, reason: 'Завершение теста' },
      { ...admin, 'idempotency-key': randomUUID() },
    );
    const disconnected = once(socket, 'disconnect', { signal: AbortSignal.timeout(8000) });
    await request('DELETE', path, undefined, admin);
    await get('/wallet', member, 404);
    await disconnected;
    assert.ok(
      anotherTab.connected,
      'Отзыв членства не затрагивает вторую организацию в той же сессии',
    );
    const loggedOut = once(anotherTab, 'disconnect', { signal: AbortSignal.timeout(8000) });
    await post('/auth/logout', {}, guest.h);
    await loggedOut;
    await get('/me', guest.h, 401);
    await post('/organizations', { name: 'Revoked' }, guest.h, 401);
    await post(
      '/organizations',
      { name: 'Bad origin' },
      { ...owner.h, origin: 'https://untrusted.invalid' },
      403,
    );
    await post('/organizations', { name: 'Bad origin' }, { ...owner.h, origin: '' }, 403);
    assert.equal((await get('/organizations/mine', owner.h)).data.items.length, 1);
    let limited;
    for (let i = 0; i < 21; i++) {
      const result = await post('/auth/login', {}, {}, null);
      if (result.status === 429) {
        limited = result;
        break;
      }
      assert.equal(result.status, 400);
    }
    assert.ok(limited?.headers.get('retry-after'));
    console.log('AUTH-02: одновременное погашение и отзыв подтверждены');
    console.log('AUTH-04: отзыв сессии, CSRF, Origin, чужой токен');
  } finally {
    sockets.forEach((s) => s.close());
    await app.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
