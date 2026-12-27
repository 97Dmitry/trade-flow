const assert = require("node:assert/strict");

// Передать менеджер одного read-only snapshot с хотя бы одним PUBLISHED лотом.
module.exports = async function checkCatalogPhase(manager, PgAuctionReader, phaseAt) {
  const unit = { snapshot: (work) => work(manager) };
  const [lot] = await manager.query(
    `
      SELECT id, starts_at, ends_at
      FROM auctions
      WHERE status = 'PUBLISHED'
      ORDER BY ends_at, id
      LIMIT 1
    `,
  );

  assert.ok(lot, "Для проверки фазы нужен опубликованный лот");
  const start = lot.starts_at.getTime();
  const end = lot.ends_at.getTime();

  for (const now of [start - 1, start, start + 1, end - 1, end, end + 1]) {
    const expected = phaseAt("PUBLISHED", start, end, now);
    const reader = new PgAuctionReader(unit, { now: async () => new Date(now) });

    for (const phase of ["SCHEDULED", "LIVE", "SETTLING"]) {
      // Первый лот по (ends_at,id) остаётся первым в любой выборке, куда он попал.
      const { items } = await reader.listAuctions({ phase, sort: "ending_soon", limit: 1 });

      assert.equal(
        items[0]?.id === lot.id,
        phase === expected,
        `${now}: SQL ${phase}, domain ${expected}`,
      );
      if (phase === expected) assert.equal(items[0].phase, expected);
    }
  }
};
