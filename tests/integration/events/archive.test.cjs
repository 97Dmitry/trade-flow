require("../../support/database.cjs");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, appendFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { fixture } = require("../../support/auction-fixture.cjs");
const { cli } = require("../../support/apps.cjs");

const { exportArchive, readArchive, verifyEvents } = cli("@tradeflow/platform/cli");

async function upgrade() {
  const url = new URL(process.env.DATABASE_URL);

  url.username = "tf_operator";
  url.password = process.env.OPERATOR_DB_PASSWORD;
  const root = mkdtempSync(join(tmpdir(), "tf-import-"));
  const f = await fixture();

  async function snapshot(name) {
    const path = join(root, name);
    const info = await exportArchive(url.href, path, { batch: 2 });
    const events = [];
    for await (const part of readArchive(path, info.hash)) events.push(...part.events);
    assert.equal(info.manifest.lots, 4);
    assert.equal(info.manifest.incomplete, 0);
    assert.equal(new Set(events.map((e) => e.eventId)).size, events.length);
    assert.equal(events.filter((e) => e.eventType === "NotificationRecorded").length, 0);
    assert.equal(events.filter((e) => e.eventType === "AuctionPublished").length, 4);
    assert.equal(events.filter((e) => e.eventType === "AuctionCancelled").length, 1);
    assert.equal(events.filter((e) => e.eventType === "BidAccepted").length, 2);

    for (const e of events.filter((e) => e.eventType === "BidAccepted")) {
      const b = await f.one("SELECT * FROM bids WHERE id = $1", [e.data.bidId]);

      assert.equal(e.data.previousEndsAt, b.previous_ends_at.toISOString());
      assert.equal(e.data.snapshot.endsAt, b.new_ends_at.toISOString());
      assert.equal(e.data.acceptedAt, b.accepted_at.toISOString());
      assert.equal(e.data.bidderOrgId, b.bidder_org_id);
    }

    assert.equal(
      events.filter(
        (e) => e.eventType === "BidAccepted" && e.data.previousEndsAt !== e.data.snapshot.endsAt,
      ).length,
      1,
    );

    for (const e of events.filter((e) => e.eventType === "DealSettled")) {
      const d = await f.one("SELECT * FROM deals WHERE auction_id = $1", [e.auctionId]);

      assert.equal(e.data.dealId, d.id);
      assert.equal(e.data.winningBidId, d.winning_bid_id);
      assert.equal(e.data.amountMinor, d.amount_minor);
      assert.equal(e.occurredAt, d.settled_at.toISOString());
    }

    return { events, info, path };
  }

  try {
    const proofs = await f.rows(
      `
        SELECT generation, start_vector->0->>'offset' AS start, applied_until::text AS applied,
          boundary->0->>'offset' AS checked, topic_id
        FROM projection_runs
        LEFT JOIN projection_progress USING (group_name)
        LEFT JOIN projection_checks USING (group_name)
        ORDER BY generation
      `,
    );

    assert.deepEqual(proofs, [
      {
        generation: "g0001",
        start: "10",
        applied: "9007199254740993",
        checked: "9007199254740993",
        topic_id: "original",
      },
      { generation: "g0002", start: "10", applied: null, checked: null, topic_id: null },
    ]);
    const { id } = await f.one("SELECT id FROM auctions WHERE status = 'PUBLISHED'");
    const before = await f.inspect(id);

    assert.equal(before.active, 1);
    const first = await snapshot("first");
    const again = await snapshot("again");

    assert.deepEqual(first.events, again.events);
    assert.deepEqual(await f.inspect(id), before);
    assert.equal(first.events.filter((e) => e.eventType === "DealSettled").length, 1);
    const docs = first.events.filter((e) => e.eventType === "AuctionSearchDocumentChanged");

    assert.equal(docs.length, 4);
    assert.equal(docs.filter((e) => e.data.visible).length, 1);
    assert.ok(await f.closeNext());
    const final = await snapshot("final");

    assert.equal(final.events.filter((e) => e.eventType === "DealSettled").length, 2);
    assert.equal(
      final.events.filter((e) => e.eventType === "AuctionSearchDocumentChanged" && e.data.visible)
        .length,
      0,
    );
    const registered = await f.rows(
      "SELECT payload FROM integration_events WHERE stream <> 'notifications'",
    );

    assert.equal(registered.length, 3);
    for (const { payload } of registered)
      assert.deepEqual(
        final.events.find((e) => e.eventId === payload.eventId),
        payload,
      );
    assert.equal((await f.inspect(id)).settlements, 1);
    assert.equal((await verifyEvents(url.href)).pending, 5);
    await f.verify();
    appendFileSync(join(final.path, final.info.manifest.files[0].name), " ");
    await assert.rejects(async () => {
      for await (const _part of readArchive(final.path, final.info.hash)) assert.fail();
    }, /CHECKSUM/);
    console.log(
      "EV-08: 0013 → текущая схема, два импорта, 4 лота, 2 сделки, сохранённый резерв и контроль сумм",
    );
    console.log("TF-CHECK tests/integration/events/archive.test.cjs#upgrade");
  } finally {
    await f.end();
    rmSync(root, { recursive: true, force: true });
  }
}

upgrade().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
