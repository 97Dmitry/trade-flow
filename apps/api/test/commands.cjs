require('./integration/setup');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { AppDataSource: db } = require('../dist/src/data-source');
const { AppModule } = require('../dist/src/app.module');
const { OrganizationService } = require('../dist/src/organization/services/organization.service');
const { AuctionService } = require('../dist/src/auction/services/auction.service');
const { AuditService } = require('../dist/src/audit/services/audit.service');
const { IdempotencyService } = require('../dist/src/core/services/idempotency.service');
const { ConflictException } = require('@nestjs/common');
const { lockMembership } = require('../dist/src/organization/access');

async function fault(service, method, command) {
  const original = service[method];
  service[method] = async function (...args) {
    await original.apply(this, args);
    throw new Error('injected failure');
  };
  try {
    await assert.rejects(command, /injected failure/);
  } finally {
    service[method] = original;
  }
}

async function run() {
  const app = await Test.createTestingModule({ imports: [AppModule] }).compile();
  await db.initialize();
  try {
    const actor = randomUUID();
    await db.query(
      `INSERT INTO users(id,email_normalized,password_hash,display_name) VALUES($1,'owner@example.org','unused','Owner')`,
      [actor],
    );
    const key = randomUUID();
    const create = () =>
      app.get(OrganizationService).createOrganization('Test company', actor, key);
    await fault(app.get(AuditService), 'log', create);
    for (const table of [
      'organizations',
      'memberships',
      'wallets',
      'ledger_accounts',
      'audit_log',
      'idempotency_keys',
    ]) {
      assert.deepEqual(await db.query(`SELECT 1 FROM ${table}`), [], table);
    }
    const { body: org } = await create();
    assert.equal((await create()).body.id, org.id);
    const [{ id: categoryId }] = await db.query('SELECT id FROM categories LIMIT 1');
    const draftKey = randomUUID();
    const submit = () =>
      app.get(AuctionService).execute(actor, org.id, draftKey, {
        kind: 'CREATE_AUCTION',
        body: {
          title: 'Test lot',
          description: 'Integration test auction',
          categoryId,
          city: 'Москва',
          quantity: 1,
          unit: 'шт',
          startMinor: '100',
          stepMinor: '10',
          durationSeconds: 120,
        },
      });
    await fault(app.get(IdempotencyService), 'saveResult', submit);
    assert.deepEqual(await db.query('SELECT 1 FROM auctions'), []);
    assert.deepEqual(await db.query(`SELECT 1 FROM audit_log WHERE entity_type='auction'`), []);
    assert.deepEqual(await db.query('SELECT 1 FROM idempotency_keys WHERE key=$1', [draftKey]), []);
    const results = await Promise.all(Array.from({ length: 20 }, submit));
    assert.equal(results.filter((r) => !r.replayed).length, 1);
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
    assert.equal((await db.query('SELECT id FROM auctions')).length, 1);
    console.log(
      'R03: оба отката, повтор создания компании и 20 параллельных команд создания лота прошли',
    );
    const commands = app.get(IdempotencyService);
    const command = {
      actorId: actor,
      orgId: org.id,
      operation: 'PLACE_BID',
      key: randomUUID(),
      method: 'POST',
      path: `/auctions/${results[0].body.id}/bids`,
      body: { amountMinor: '101' },
      status: 201,
      authorize: (m) => lockMembership(m, actor, org.id, ['OWNER']),
    };
    const fail = () => assert.fail('unexpected retry of business action');
    const refused = await commands.execute(command, async (m) => {
      await m.query('UPDATE wallets SET available_minor=1 WHERE org_id=$1', [org.id]);
      throw new ConflictException({ code: 'BID_TOO_LOW', message: 'Цена изменилась' });
    });
    assert.equal(refused.status, 409);
    assert.equal(
      (await db.query('SELECT available_minor FROM wallets WHERE org_id=$1', [org.id]))[0]
        .available_minor,
      '0',
    );
    assert.deepEqual(await commands.execute(command, fail), { ...refused, replayed: true });
    for (const diff of [
      { body: { amountMinor: '102' } },
      { path: `/auctions/${randomUUID()}/bids` },
    ]) {
      await assert.rejects(
        commands.execute({ ...command, ...diff }, fail),
        (e) => e.getResponse().code === 'IDEMPOTENCY_CONFLICT',
      );
    }
    assert.equal(
      (
        await db.query(
          `SELECT expires_at='infinity'::timestamptz AS permanent FROM idempotency_keys WHERE key=$1`,
          [command.key],
        )
      )[0].permanent,
      true,
    );
    const retry = { ...command, key: randomUUID() };
    let calls = 0;
    const ok = await commands.execute(retry, async () => {
      if (++calls < 3)
        throw Object.assign(new Error('transient'), { code: calls === 1 ? '40001' : '40P01' });
      return { accepted: true };
    });
    assert.equal(calls, 3);
    assert.equal(ok.body.accepted, true);
    await db.query(
      `UPDATE idempotency_keys SET expires_at=clock_timestamp()-interval '1 second' WHERE key=$1`,
      [draftKey],
    );
    assert.notEqual((await submit()).body.id, results[0].body.id);
    console.log('R05: сохранённый отказ, savepoint, конфликт, срок действия и повтор транзакции');
  } finally {
    await app.close();
    if (db.isInitialized) await db.destroy();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
