const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

exports.checkDraftPatch = async ({ request, post, get, admin, draft }) => {
  const command = () => ({ ...admin, "idempotency-key": randomUUID() });
  const editable = (await post("/auctions", draft, command(), 201)).data;
  const editUrl = `/auctions/${editable.id}`;
  const patch = (body, status = 200) => request("PATCH", editUrl, body, command(), status);
  const cleared = {
    city: null,
    description: null,
    categoryId: null,
    quantity: null,
    stepMinor: null,
  };

  await patch({ expectedVersion: 1, ...cleared });
  const reopened = (await get(editUrl, admin)).data;
  for (const [k, v] of Object.entries({ ...draft, ...cleared, version: 2 }))
    assert.equal(reopened[k], v, k);
  await patch({ expectedVersion: 2, title: null }, 400);
  await patch({ expectedVersion: null, city: "Москва" }, 400);
  const stale = { expectedVersion: 1, city: "Омск" };
  const keyed = await patch(stale, 409);
  const unkeyed = await request("PATCH", editUrl, stale, admin, 409);

  for (const { data, headers } of [keyed, unkeyed]) {
    assert.equal(data.code, "VERSION_CONFLICT");
    assert.deepEqual(data.details, { version: 2 });
    assert.equal(data.requestId, headers.get("x-request-id"));
    assert.equal(headers.has("idempotency-replayed"), false);
  }

  assert.equal((await get(editUrl, admin)).data.city, null);
  await post(`${editUrl}/publish`, { expectedVersion: 2 }, command(), 409);
  await request("PATCH", editUrl, { expectedVersion: 2, city: "Омск" }, admin);
  const partial = (await get(editUrl, admin)).data;

  assert.equal(partial.description, null);
  assert.equal(partial.city, "Омск");
  await patch({ ...draft, expectedVersion: 3, startsAt: "now" });
  await post(`${editUrl}/publish`, { expectedVersion: 4 }, command());
  await patch({ expectedVersion: 5, city: null }, 409);
  const closed = await request("PATCH", editUrl, { expectedVersion: 5, city: null }, admin, 409);

  assert.equal(closed.data.code, "INVALID_TRANSITION");
  await post(`${editUrl}/cancel`, { expectedVersion: 5, reason: "Проверка черновика" }, command());
  console.log("F5: очистка PATCH, частичное обновление, версии и условия публикации");
};
