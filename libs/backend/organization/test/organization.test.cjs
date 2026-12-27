const { createDemoOrganization } = require("../dist/cli");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { fingerprint } = require("@tradeflow/platform");
const { OrganizationCommands, OrganizationError } = require("../dist");
const { listMembers } = require("../dist/application/queries/list-members");
const { listInvitations } = require("../dist/application/queries/list-invitations");

const org = { id: "org", name: "Компания", status: "active" };
const member = { id: "member", userId: "trader", role: "TRADER", status: "active" };
const refusal = (reason) => (error) =>
  error instanceof OrganizationError && error.reason === reason;

function scenario(rows, replay) {
  const calls = [];
  const m = {
    queryRunner: { isTransactionActive: true },
    async query(sql, params) {
      calls.push({ sql, params });
      assert.ok(rows.length, `Unexpected query: ${sql}`);

      return rows.shift();
    },
  };
  const ledger = {
    inTransaction(manager) {
      assert.equal(manager, m);

      return {
        async openWallet(id) {
          calls.push({ wallet: id });
        },
      };
    },
  };
  const commands = new OrganizationCommands(
    { run: (work) => work(m) },
    {
      async execute(manager, command, apply) {
        assert.equal(manager, m);
        calls.push({ command });
        if (replay) return { status: 201, body: replay, replayed: true };

        const result = await apply();

        calls.push({ result });

        return { ...result, replayed: false };
      },
    },
    ledger,
    {
      async log(entry, manager) {
        assert.equal(manager, m);
        calls.push({ entry });
      },
    },
    {
      async save(manager, event) {
        assert.equal(manager, m);
        calls.push({ event });
      },
    },
  );

  return { commands, calls, m, ledger };
}

test("Создание: OWNER, кошелёк и аудит на одном менеджере до квитанции", async () => {
  const { commands, calls } = scenario([[org], []]);
  const result = await commands.createOrganization(org.name, "actor", "key");

  assert.deepEqual(calls[0].command, {
    operation: "CREATE_ORGANIZATION",
    actorId: "actor",
    orgId: null,
    key: "key",
    fingerprint: fingerprint("POST", "/organizations", { name: org.name }),
    policy: { required: false, retention: "day" },
  });
  assert.match(calls[2].sql, /'OWNER'/);
  assert.deepEqual(calls[2].params, ["org", "actor"]);
  assert.equal(calls[3].wallet, "org");
  assert.equal(calls[4].entry.action, "ORGANIZATION_CREATED");
  assert.deepEqual(result, { status: 201, body: org, replayed: false });
  const replay = scenario([], org);

  assert.equal((await replay.commands.createOrganization(org.name, "actor", "key")).replayed, true);
  assert.equal(replay.calls.length, 1);
});

test("CLI использует внешнюю транзакцию, без неё запись не начинается", async () => {
  const { m, ledger, calls } = scenario([[org], []]);

  await assert.rejects(
    createDemoOrganization({}, ledger, org.name, "actor"),
    /transaction required/,
  );
  assert.equal(await createDemoOrganization(m, ledger, org.name, "actor"), "org");
  assert.equal(calls[2].wallet, "org");
});

test("AUTH-04: только хеш в БД и только идентификатор в квитанции, повтор без секрета", async () => {
  const { commands, calls } = scenario([[{ role: "OWNER" }], [{ id: "invite" }]]);
  const { token } = await commands.inviteMember(
    "org",
    " User@EXAMPLE.org ",
    "TRADER",
    "owner",
    "key",
  );

  assert.match(token, /^[0-9a-f]{64}$/);
  assert.match(calls[0].sql, /FOR SHARE/);
  assert.deepEqual(calls[1].command, {
    operation: "CREATE_INVITATION",
    actorId: "owner",
    orgId: "org",
    key: "key",
    fingerprint: fingerprint("POST", "/invitations", { email: "user@example.org", role: "TRADER" }),
    policy: { required: false, retention: "day" },
  });
  assert.equal(calls[2].params[4], createHash("sha256").update(token).digest("hex"));
  assert.equal(JSON.stringify(calls).includes(token), false);
  assert.deepEqual(calls[4].result, { status: 201, body: { invitationId: "invite" } });
  const replay = scenario([[{ role: "OWNER" }]], { invitationId: "invite" });

  await assert.rejects(
    replay.commands.inviteMember("org", "user@example.org", "TRADER", "owner", "key"),
    refusal("conflict"),
  );
  assert.equal(replay.calls.length, 2);
});

test("Право проверяется до ключа, OWNER нельзя пригласить, назначить или отозвать", async () => {
  const denied = scenario([[{ role: "VIEWER" }]]);

  await assert.rejects(
    denied.commands.inviteMember("org", "a@b.ru", "TRADER", "viewer", "key"),
    refusal("forbidden"),
  );
  assert.equal(denied.calls.length, 1);
  const owner = [{ role: "OWNER" }];

  await assert.rejects(
    scenario([owner]).commands.inviteMember("org", "a@b.ru", "OWNER", "owner"),
    refusal("invalid"),
  );
  await assert.rejects(
    scenario([owner, [member]]).commands.changeRole("org", "trader", "OWNER", "owner"),
    refusal("invalid"),
  );
  await assert.rejects(
    scenario([owner, [{ ...member, role: "OWNER" }]]).commands.revokeMembership(
      "org",
      "trader",
      "owner",
    ),
    refusal("invalid"),
  );
  await assert.rejects(
    scenario([owner, [member]]).commands.revokeMembership("org", "trader", "trader"),
    refusal("invalid"),
  );
});

test("AUTH-02: истечение после ожидания блокировки и активное членство прерывают принятие", async () => {
  const invite = [{ id: "invite", orgId: "org", orgName: "Компания", role: "TRADER" }];

  for (const [rows, reason] of [
    [[[]], "missing"],
    [[invite, [[], 0]], "missing"],
    [[invite, [[], 1], [], []], "conflict"],
  ]) {
    const { commands, calls } = scenario(rows);

    await assert.rejects(commands.acceptInvitation("token", "trader"), refusal(reason));
    assert.ok(!calls.some((c) => c.entry));
  }

  const { commands, calls } = scenario([invite, [[], 1], [], [{ id: "member" }]]);

  assert.deepEqual(await commands.acceptInvitation("token", "trader"), {
    orgId: "org",
    orgName: "Компания",
    role: "TRADER",
  });
  assert.match(calls[2].sql, /pg_advisory_xact_lock\(/);
  assert.deepEqual(calls[2].params, ["trader", "org"]);
  assert.match(calls[3].sql, /INSERT INTO memberships/);
  assert.equal(calls[4].entry.entityId, "member");
});

test("AUTH-02: отзыв и смена роли сигнализируют о перепроверке доступа", async () => {
  for (const revoke of [true, false]) {
    const { commands, calls } = scenario([[{ role: "OWNER" }], [member], [[], 1]]);
    const result = await (revoke
      ? commands.revokeMembership("org", "trader", "owner")
      : commands.changeRole("org", "trader", "VIEWER", "owner"));

    assert.deepEqual(
      result,
      revoke ? { ...member, status: "revoked" } : { ...member, role: "VIEWER" },
    );
    assert.deepEqual(calls[3].event, {
      stream: "membership",
      aggregateId: "org",
      version: 1,
      payload: {},
    });
    assert.deepEqual(calls[4].entry.changes, { role: result.role, status: result.status });
  }
});

test("Отзыв приглашения ограничен организацией, повтор не пишет аудит", async () => {
  const { commands, calls } = scenario([
    [{ role: "OWNER" }],
    [[], 1],
    [{ role: "OWNER" }],
    [[], 0],
  ]);

  await commands.revokeInvitation("invite", "owner", "org");
  assert.deepEqual(calls[1].params, ["invite", "org"]);
  assert.equal(calls[2].entry.action, "INVITATION_REVOKED");
  await assert.rejects(commands.revokeInvitation("invite", "owner", "org"), refusal("missing"));
  assert.equal(calls.length, 5);
});

test("Списки участников и приглашений закрыты для VIEWER", async () => {
  const reader = { getMembership: async () => ({ role: "VIEWER" }) };

  await assert.rejects(listInvitations(reader, "org", "viewer", {}), refusal("forbidden"));
  await assert.rejects(listMembers(reader, "org", "viewer", {}), refusal("missing"));
});
