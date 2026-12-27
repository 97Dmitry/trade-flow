import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(id, context, next) {
    return next(id === "client-only" ? "data:text/javascript,export{}" : id, context);
  },
});
const { browserSession } = await import("../src/shared/api/client.ts");

hooks.deregister();

const org = { id: "company", role: "MANAGER" };
const user = { id: "actor", csrfToken: "token" };

function connect(t, replies, organization = org) {
  const events = [];
  const reads = [];

  globalThis.window = new EventTarget();
  globalThis.location = { origin: "https://example.invalid" };
  t.mock.method(globalThis, "fetch", async (url, { headers }) => {
    reads.push([
      url.pathname + url.search,
      headers.get("X-Expected-User-Id"),
      headers.get("X-Organization-Id"),
    ]);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;

    return reply;
  });
  const session = browserSession(user, organization ?? undefined, (reason) => events.push(reason));
  const disconnect = session.connect();

  t.after(() => {
    disconnect();
    delete globalThis.window;
    delete globalThis.location;
  });
  assert.deepEqual(reads, []);

  async function trigger(event) {
    window.dispatchEvent(new Event(event));
    await new Promise((resolve) => setImmediate(resolve));
  }

  return { events, reads, session, trigger };
}

test("Фокус: после отзыва членства черновик теряет контекст и старый клиент остановлен", async (t) => {
  const { events, reads, session, trigger } = connect(t, [
    Response.json({ items: [{ ...org, id: "other" }], nextCursor: null }),
  ]);

  await trigger("focus");
  assert.deepEqual(reads, [["/api/v1/organizations/mine", user.id, org.id]]);
  assert.deepEqual(events, ["membership"]);
  await assert.rejects(session.api("get", "/me", {}), { name: "AbortError" });
  await trigger("online");
  assert.equal(reads.length, 1);
});

test("Восстановление: роль на второй странице, сбой сети и подтверждённая смена роли", async (t) => {
  const { events, reads, trigger } = connect(t, [
    Response.json({ items: [], nextCursor: "more" }),
    Response.json({ items: [org], nextCursor: null }),
    new TypeError("offline"),
    Response.json({}, { status: 503 }),
    Response.json({ items: [{ ...org, role: "VIEWER" }], nextCursor: null }),
  ]);

  await trigger("online");
  assert.deepEqual(reads[1], ["/api/v1/organizations/mine?cursor=more", user.id, org.id]);
  await trigger("focus");
  await trigger("online");
  assert.deepEqual(events, []);
  await trigger("online");
  assert.deepEqual(events, ["role"]);
});

test("BASE-03: неизвестный 403 скрывает данные до проверки и отменяет запоздалый ответ", async (t) => {
  const late = Promise.withResolvers();
  const check = Promise.withResolvers();
  const { events, reads, session } = connect(t, [
    late.promise,
    Response.json({ code: "FORBIDDEN" }, { status: 403 }),
    check.promise,
  ]);
  const previous = session.api("get", "/reports/summary", {});
  const denied = session.api("get", "/wallet", {});

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["checking"]);
  assert.deepEqual(reads.at(-1), ["/api/v1/organizations/mine", user.id, org.id]);
  late.resolve(Response.json({ secret: "late" }));
  await assert.rejects(previous, { name: "AbortError" });
  check.resolve(Response.json({ items: [org], nextCursor: null }));
  await assert.rejects(denied, { name: "AbortError" });
  assert.deepEqual(events, ["checking", "restricted"]);
  await assert.rejects(session.api("get", "/wallet", {}), { name: "AbortError" });
  assert.equal(reads.length, 3);
});

test("Нет сети после 403: ручная проверка; CSRF и бизнес-отказ различаются", async (t) => {
  const denied = (code) => Response.json({ code }, { status: 403 });
  const { events, session } = connect(t, [
    denied("OWN_AUCTION"),
    denied("UNKNOWN"),
    new TypeError("offline"),
  ]);

  await assert.rejects(session.api("post", "/auctions/{id}/bids", { params: { id: "lot" } }), {
    status: 403,
  });
  assert.deepEqual(events, []);
  await assert.rejects(session.api("get", "/wallet", {}), { name: "AbortError" });
  assert.deepEqual(events, ["checking", "unverified"]);
});

test("CSRF_INVALID завершает сеанс без повторной проверки роли", async (t) => {
  const { events, session } = connect(t, [
    Response.json({ code: "CSRF_INVALID" }, { status: 403 }),
  ]);

  await assert.rejects(session.api("post", "/auth/logout", {}), { name: "AbortError" });
  assert.deepEqual(events, ["logout"]);
});

test("При смене актёра 401 прерывает проверку членства и завершает старый сеанс", async (t) => {
  const { events, trigger } = connect(t, [Response.json({ message: "denied" }, { status: 401 })]);

  await trigger("focus");
  assert.deepEqual(events, ["logout"]);
});

test("Без выбранной компании фокус проверяет только актёра", async (t) => {
  const { events, reads, trigger } = connect(t, [Response.json(user)], null);

  await trigger("focus");
  assert.deepEqual(reads, [["/api/v1/me", user.id, null]]);
  assert.deepEqual(events, []);
});
