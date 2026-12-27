const assert = require("node:assert/strict");
require("../../support/database.cjs");
const { verify } = require("../contracts/contract.cjs");
const { api } = require("../../support/apps.cjs");

const { createApp } = api("./dist/main.js");

exports.reports = async ({ accounts, password, auctionId }, noDeal) => {
  process.env.LOGIN_LIMIT = "50";
  const app = await createApp();

  try {
    await app.listen(0, "127.0.0.1");
    const base = (await app.getUrl()) + "/api/v1";

    for (const { email, orgId, role } of accounts) {
      const headers = { origin: process.env.ALLOWED_ORIGINS };
      const login = await fetch(base + "/auth/login", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      assert.equal(login.status, 200);
      headers.cookie = login.headers.get("set-cookie").split(";")[0];
      headers["x-organization-id"] = orgId;
      headers["x-csrf-token"] = (await login.json()).csrfToken;

      const get = async (path, expected = 200, method = "GET") => {
        const r = await fetch(base + path, { headers, method });

        assert.equal(r.status, expected, path);
        const data = path.includes(".csv") ? await r.text() : await r.json();

        verify(method, path, r.status, data);

        return data;
      };

      const summary = await get("/reports/summary");
      const seller = role === "seller",
        winner = role === "a";

      assert.deepEqual(
        summary.sales,
        seller ? { count: 1, sumMinor: "11000000" } : { count: 0, sumMinor: "0" },
      );
      assert.equal(summary.winRatePercent, seller ? null : winner ? 100 : 0);
      assert.equal(summary.purchases.sumMinor, winner ? "11000000" : "0");
      assert.equal(summary.activeHoldsMinor, "0");
      assert.equal((await get("/reports/summary.csv")).includes('"11000000"'), seller || winner);
      const deal = await get("/deals/" + auctionId, role === "b" ? 404 : 200);

      if (role !== "b") {
        assert.equal(deal.amountMinor, "11000000");
        assert.ok(deal.transactionId);
        const past = await get("/reports/summary?to=" + encodeURIComponent(deal.settledAt));

        assert.equal(past.sales.count + past.purchases.count, 0);
      }

      for (const id of noDeal) await get("/deals/" + id, 404);
      const list = await get(
        seller
          ? "/me/auctions?phase=SOLD"
          : "/me/participations?participation=" + (winner ? "WON" : "LOST"),
      );

      assert.deepEqual(
        list.items.map((i) => i.id),
        [auctionId],
      );
      const { items } = await get("/wallet/entries");
      const csv = await get("/wallet/entries.csv");

      assert.deepEqual(
        csv.trim().split("\r\n").slice(1),
        items.map((x) =>
          [x.id, x.transactionId, x.auctionId, x.kind, x.account, x.signedAmountMinor, x.createdAt]
            .map((v) => `"${v ?? ""}"`)
            .join(","),
        ),
      );
      const first = await get("/wallet/entries?limit=1");

      if (items.length > 1) {
        const rest = await get("/wallet/entries?cursor=" + first.nextCursor);

        assert.deepEqual([...first.items, ...rest.items], items);
        await get("/wallet/entries?kind=HOLD&cursor=" + first.nextCursor, 400);
      }

      const notices = await get("/notifications?unread=true");
      const notice = notices.items.find(
        (x) => x.kind === (seller ? "SOLD" : winner ? "WON" : "LOST"),
      );

      assert.ok(notice);
      for (let i = 0; i < 2; i++) await get("/notifications/" + notice.id + "/read", 200, "PATCH");
      assert.ok(!(await get("/notifications?unread=true")).items.some((x) => x.id === notice.id));
      await get("/audit");
    }

    console.log("REP-01: SOLD, UNSOLD, CANCELLED, границы периода, доступ к сделке, выписка и CSV");
    console.log("TF-CHECK tests/integration/reporting/reports.test.cjs#reports");
  } finally {
    await app.close();
  }
};
