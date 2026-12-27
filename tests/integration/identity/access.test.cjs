require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { api } = require("../../support/apps.cjs");

const { ResolveSession } = api("@tradeflow/identity");
const { AuctionQueries, AuctionNotFound } = api("@tradeflow/auction");

exports.checkAccess = async ({
  app,
  request,
  post,
  get,
  admin,
  guest,
  member,
  path,
  socket,
  anotherTab,
}) => {
  const resolve = () => app.get(ResolveSession).execute(guest.h.cookie.split("=")[1]);
  const { data: draft } = await post(
    "/auctions",
    { title: "Закрытый черновик" },
    { ...admin, "idempotency-key": randomUUID() },
    201,
  );
  const url = `/auctions/${draft.id}`;

  assert.equal((await get(url, member)).data.canEdit, true);
  await get(`${url}/bids`, member);
  const queries = app.get(AuctionQueries);
  const manager = { id: member["x-organization-id"], role: "MANAGER" };

  const stale = async () => {
    await assert.rejects(queries.details(draft.id, guest.id, manager), AuctionNotFound);
    await assert.rejects(queries.history(draft.id, guest.id, manager, {}), AuctionNotFound);
  };

  await request("PATCH", path, { role: "VIEWER" }, admin);
  await stale();
  await request("PATCH", path, { role: "MANAGER" }, admin);

  // Отзыв завершается после проверки guard, до открытия снимка карточки.
  const disconnected = once(socket, "disconnect", { signal: AbortSignal.timeout(8000) });
  const details = queries.details;
  let revoked = false;

  queries.details = async function (id, actor, org) {
    assert.equal(actor, guest.id);
    assert.equal(org.role, "MANAGER");
    await request("DELETE", path, undefined, admin);
    revoked = true;

    return details.call(this, id, actor, org);
  };

  try {
    await get(url, member, 404);
    assert.ok(revoked);
  } finally {
    queries.details = details;
  }

  await stale();
  await get("/wallet", member, 404);
  await get("/notifications", member, 404);
  await disconnected;
  assert.ok(
    anotherTab.connected,
    "Отзыв членства не затрагивает вторую организацию в той же сессии",
  );
  assert.equal((await resolve())?.userId, guest.id);
  const loggedOut = once(anotherTab, "disconnect", { signal: AbortSignal.timeout(8000) });

  await post("/auth/logout", {}, guest.h);
  await loggedOut;
  assert.ok((await resolve()) === null);
  await get("/me", guest.h, 401);
  await post("/organizations", { name: "Revoked" }, guest.h, 401);
  console.log("AUTH-02: TF-CHECK tests/integration/identity/access.test.cjs#checkAccess");
};
