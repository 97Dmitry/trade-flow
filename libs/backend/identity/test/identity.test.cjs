const { createDemoUser, createDemoSession } = require("../dist/cli");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createHash } = require("node:crypto");
const { RegisterUser, SignIn, SignOut, ResolveSession } = require("../dist");
const { SessionStore } = require("../dist/infrastructure/session-store");

const profile = { id: "u", email: "user@example.org", displayName: "Анна", status: "active" };
const input = { email: " USER@example.org ", password: "secret", displayName: "Анна" };
const credentials = { ...profile, passwordHash: "hash" };
const session = { sessionId: "s", userId: "u", token: "new", csrfToken: "csrf" };

test("Регистрация нормализует email и возвращает только профиль либо конфликт", async () => {
  const passwords = {
    hash: async (value) => {
      assert.equal(value, input.password);

      return "hash";
    },
  };
  const users = {
    insert: async (data) => {
      assert.deepEqual(data, { email: profile.email, displayName: "Анна", passwordHash: "hash" });

      return credentials;
    },
  };
  const register = new RegisterUser(users, passwords);

  assert.deepEqual(await register.execute(input), profile);
  users.insert = async () => null;
  assert.equal(await register.execute(input), null);
});

test("Неверный пароль, неизвестный или отключённый пользователь не получают сессию", async () => {
  const calls = [];
  const passwords = {
    hash: async () => calls.push("hash"),
    verify: async () => {
      calls.push("verify");

      return false;
    },
  };

  for (const user of [null, { ...credentials, status: "inactive" }, credentials]) {
    const signIn = new SignIn({ credentials: async () => user }, passwords, {});

    assert.equal(await signIn.execute(input), null);
  }

  assert.deepEqual(calls, ["hash", "hash", "verify"]);
});

test("Вход передаёт в ротацию только контекст сессии и устанавливает 12 часов", async () => {
  const context = { previousToken: "old", ipAddress: "127.0.0.1", userAgent: "test" };
  const signIn = new SignIn(
    { credentials: async (email) => (email === profile.email ? credentials : null) },
    { verify: async (password, hash) => password === input.password && hash === "hash" },
    {
      rotate: async (...args) => {
        assert.deepEqual(args, ["u", 12, context]);

        return session;
      },
    },
  );

  assert.deepEqual(await signIn.execute({ ...input, ...context }), {
    ...session,
    email: profile.email,
    displayName: "Анна",
  });
});

test("Ротация использует один менеджер и передаёт в БД только хеши токенов", async () => {
  const calls = [];
  const manager = {
    query: async (_, params) => {
      calls.push(params);

      return [{ id: "s" }];
    },
  };
  const store = new SessionStore({ run: (work) => work(manager) });
  const result = await store.rotate("u", 12, { previousToken: "old" });
  const digest = (token) => createHash("sha256").update(token).digest("hex");

  assert.match(result.token, /^[a-f0-9]{64}$/);
  assert.match(result.csrfToken, /^[a-f0-9]{64}$/);
  assert.notEqual(result.token, result.csrfToken);
  assert.deepEqual(calls, [
    ["u", digest(result.token), 12, result.csrfToken, null, null],
    [digest("old")],
  ]);
});

test("После выхода повторная проверка обращается к хранилищу", async () => {
  let active = true;
  const store = {
    resolve: async (token) => (active && token === "new" ? { sessionId: "s" } : null),
    revoke: async (id) => {
      if (id === "s") active = false;
    },
  };
  const lookup = new ResolveSession(store);

  await new SignOut(store).execute((await lookup.execute("new")).sessionId);
  assert.equal(await lookup.execute("new"), null);
});

test("Демо использует переданный менеджер, заданный id и готовый хеш", async () => {
  const manager = {
    query: async (_, params) => {
      assert.deepEqual(params, ["u", profile.email, "hash", "Анна"]);

      return [profile];
    },
  };

  assert.equal(await createDemoUser(manager, credentials), "u");
  manager.query = async () => [];
  await assert.rejects(createDemoSession("u", 1, manager), /Inactive/);
  await assert.rejects(createDemoSession("u", 13, manager), RangeError);
});
