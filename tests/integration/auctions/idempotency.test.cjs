require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { api } = require("../../support/apps.cjs");

const { Test } = api("@nestjs/testing");
const { AppDataSource: db } = api("./dist/bootstrap/database.js");
const { AppModule } = api("./dist/app.module.js");
const { OrganizationCommands, lockMembership } = api("@tradeflow/organization");
const { AuctionCommands } = api("@tradeflow/auction");
const { AuditService } = api("@tradeflow/audit");
const { PgIdempotencyStore, UnitOfWork, fingerprint } = api("@tradeflow/platform");

async function fault(service, method, command) {
  const original = service[method];

  service[method] = async function (...args) {
    await original.apply(this, args);
    throw new Error("injected failure");
  };

  try {
    await assert.rejects(command, /injected failure/);
  } finally {
    service[method] = original;
  }
}

async function run() {
  await require("./receipt-v1.cjs")();
  const app = await Test.createTestingModule({ imports: [AppModule] }).compile();

  await db.initialize();

  try {
    const actor = randomUUID();

    await db.query(
      `
        INSERT INTO users (id, email_normalized, password_hash, display_name)
        VALUES ($1, 'owner@example.org', 'unused', 'Owner')
      `,
      [actor],
    );
    const key = randomUUID();
    const create = () =>
      app.get(OrganizationCommands).createOrganization("Test company", actor, key);

    await fault(app.get(AuditService), "log", create);

    for (const table of [
      "organizations",
      "memberships",
      "wallets",
      "ledger_accounts",
      "audit_log",
      "idempotency_keys",
    ]) {
      assert.deepEqual(await db.query(`SELECT 1 FROM ${table}`), [], table);
    }

    const { body: org } = await create();

    assert.equal((await create()).body.id, org.id);
    const [{ id: categoryId }] = await db.query("SELECT id FROM categories LIMIT 1");
    const draftKey = randomUUID();
    const submit = () =>
      app.get(AuctionCommands).execute(actor, org.id, draftKey, {
        kind: "CREATE_AUCTION",
        body: {
          title: "Test lot",
          description: "Integration test auction",
          categoryId,
          city: "Москва",
          quantity: 1,
          unit: "шт",
          startMinor: "100",
          stepMinor: "10",
          durationSeconds: 120,
        },
      });
    const store = app.get(PgIdempotencyStore);

    await fault(store, "saveResult", submit);
    assert.deepEqual(await db.query("SELECT 1 FROM auctions"), []);
    assert.deepEqual(await db.query(`SELECT 1 FROM audit_log WHERE entity_type = 'auction'`), []);
    assert.deepEqual(
      await db.query("SELECT 1 FROM idempotency_keys WHERE key = $1", [draftKey]),
      [],
    );
    const results = await Promise.all(Array.from({ length: 20 }, submit));

    assert.equal(results.filter((r) => !r.replayed).length, 1);
    assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
    assert.equal((await db.query("SELECT id FROM auctions")).length, 1);
    console.log(
      "R03: оба отката, повтор создания компании и 20 параллельных команд создания лота прошли",
    );

    // Контрольный вектор v1: ["POST","/auctions",{"city":"Москва","title":"Старый лот"}].
    // Не вычисляем ожидаемый fingerprint текущей реализацией.
    const oldKey = randomUUID();
    const createV1 = (body) =>
      app.get(AuctionCommands).execute(actor, org.id, oldKey, { kind: "CREATE_AUCTION", body });
    const original = await createV1({ title: "Старый лот", city: "Москва" });
    const [saved] = await db.query(
      `
        SELECT fingerprint, http_status, result_json
        FROM idempotency_keys
        WHERE operation = 'CREATE_AUCTION'
          AND actor_id = $1
          AND org_id = $2
          AND key = $3
      `,
      [actor, org.id, oldKey],
    );

    assert.equal(
      saved.fingerprint,
      "2e5767944eba8972da34e5c001b02afd3b08b82c680f9dd236b94c250f442ee0",
    );
    assert.equal(saved.result_json.id, original.body.id);
    assert.equal(saved.http_status, 201);
    assert.deepEqual(await createV1({ city: "Москва", title: "Старый лот" }), {
      status: 201,
      body: saved.result_json,
      replayed: true,
    });
    assert.equal((await db.query("SELECT id FROM auctions")).length, 2);
    assert.equal(
      (
        await db.query(
          `
            SELECT id
            FROM audit_log
            WHERE entity_type = 'auction'
              AND entity_id = $1
          `,
          [original.body.id],
        )
      ).length,
      1,
    );
    // Проверяем SAVEPOINT на настоящем нарушении UNIQUE после первой записи.
    // Отдельная область ключей не оставляет в БД фиктивных квитанций PLACE_BID.
    const unit = app.get(UnitOfWork);
    const command = { key: randomUUID(), path: `/users/${actor}`, body: { name: "Updated" } };
    const execute = ({ key, path, body }, apply) =>
      unit.run(async (m) => {
        await lockMembership(m, actor, org.id, ["OWNER"]);

        return store.execute(
          m,
          {
            actorId: actor,
            orgId: org.id,
            operation: "TEST_PROFILE",
            key,
            fingerprint: fingerprint("PATCH", path, body),
            policy: { required: true, retention: "day" },
          },
          () => apply(m),
          (e) => (e.code === "23505" ? { status: 409, body: { code: e.code } } : undefined),
        );
      });

    const rename = async (m) => {
      const [row] = await m.query(
        `
          WITH changed AS (
            UPDATE users
            SET display_name = $2
            WHERE id = $1
            RETURNING display_name
          )
          SELECT display_name AS name
          FROM changed
        `,
        [actor, command.body.name],
      );

      return { status: 200, body: row };
    };

    const fail = () => assert.fail("unexpected retry of business action");
    const refused = await execute(command, async (m) => {
      assert.deepEqual((await rename(m)).body, command.body);
      await m.query(
        `
          INSERT INTO users (email_normalized, password_hash, display_name)
          VALUES ('owner@example.org', 'unused', 'Duplicate')
        `,
      );
      assert.fail("Expected duplicate email");
    });

    assert.deepEqual(refused, { status: 409, body: { code: "23505" }, replayed: false });
    const profile = () => db.query("SELECT display_name AS name FROM users WHERE id = $1", [actor]);

    assert.deepEqual(await profile(), [{ name: "Owner" }]);
    assert.deepEqual(await execute(command, fail), { ...refused, replayed: true });

    for (const diff of [{ body: { name: "Other" } }, { path: `/users/${randomUUID()}` }]) {
      await assert.rejects(
        execute({ ...command, ...diff }, fail),
        (e) => e.code === "IDEMPOTENCY_CONFLICT",
      );
    }

    const retry = { ...command, key: randomUUID() };
    let calls = 0;
    const ok = await execute(retry, async (m) => {
      const result = await rename(m);
      if (++calls === 1) await m.query(`DO $$ BEGIN RAISE SQLSTATE '40001'; END $$`);
      if (calls === 2) await m.query(`DO $$ BEGIN RAISE SQLSTATE '40P01'; END $$`);

      return result;
    });

    assert.equal(calls, 3);
    assert.deepEqual(ok, { status: 200, body: command.body, replayed: false });
    assert.deepEqual(await profile(), [ok.body]);
    assert.deepEqual(await execute(retry, fail), { ...ok, replayed: true });
    await db.query(
      `
        UPDATE idempotency_keys
        SET expires_at = clock_timestamp() - interval '1 second'
        WHERE key = $1
      `,
      [draftKey],
    );
    assert.notEqual((await submit()).body.id, results[0].body.id);
    console.log("R05: сохранённый отказ, savepoint, конфликт, срок действия и повтор транзакции");
  } finally {
    await app.close();
    if (db.isInitialized) await db.destroy();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
