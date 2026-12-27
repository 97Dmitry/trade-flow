const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

exports.checkInvitations = async ({ db, post, get, admin, guest, other, secret }) => {
  const invite = await post(
    "/invitations",
    { email: guest.email, role: "TRADER" },
    { ...admin, "idempotency-key": randomUUID() },
    201,
  );
  const { token } = invite.data;

  secret(token);
  const pending = (await get("/invitations", admin)).data;

  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].email, guest.email);
  assert.ok(!JSON.stringify(pending).includes(token));
  assert.deepEqual(
    await db.query(`SELECT 1 FROM idempotency_keys WHERE result_json::text LIKE $1`, [
      `%${token}%`,
    ]),
    [],
  );
  await post("/invitations/accept", { token }, other.h, 404);
  const attempts = await Promise.all(
    [1, 2].map(() => post("/invitations/accept", { token }, guest.h, null)),
  );

  assert.deepEqual(attempts.map((a) => a.status).sort(), [200, 404]);
  assert.deepEqual((await get("/invitations", admin)).data.items, []);
  console.log("AUTH-02: TF-CHECK tests/integration/identity/invitations.test.cjs#checkInvitations");
};
