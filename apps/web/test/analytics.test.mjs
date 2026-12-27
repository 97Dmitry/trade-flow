import test from "node:test";
import assert from "node:assert/strict";
import { readPeriod } from "../src/shared/lib/period.ts";
import { dates, normalized, utcRange } from "../src/features/report-period/model/url-state.ts";
import { average, percent, scale } from "../src/entities/report/model/freshness.ts";

test("AN-05: включительный день вкладки и SSR с теми же UTC-границами", () => {
  const previous = process.env.TZ;

  try {
    process.env.TZ = "Asia/Yekaterinburg";
    const q = new URLSearchParams("from=2026-12-26&to=2026-12-26&org=org");

    assert.equal(utcRange(q), null);
    assert.equal(dates(q), true);
    const local = readPeriod(q);

    assert.deepEqual(local, { from: "2026-12-25T19:00:00.000Z", to: "2026-12-26T19:00:00.000Z" });
    const p = normalized(q, local);

    process.env.TZ = "UTC";
    assert.deepEqual(utcRange(p), local);
    p.append("start", "2025-12-26T19:00:00.000Z");
    assert.equal(utcRange(p), null);
    for (const bad of [
      "from=2026-02-30&to=2026-03-01",
      "from=2026-12-26",
      "from=2027-01-01&to=2026-12-26",
    ])
      assert.equal(dates(new URLSearchParams(bad)), false);
    process.env.TZ = "Europe/Berlin";
    assert.deepEqual(readPeriod(new URLSearchParams("from=2026-03-29&to=2026-03-29")), {
      from: "2026-03-28T23:00:00.000Z",
      to: "2026-03-29T22:00:00.000Z",
    });
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("AN-08: точная средняя цена, масштаб и доля с двумя знаками", () => {
  assert.equal(average("90071992547409931", 2), "45035996273704966");
  assert.equal(average("0", 0), null);
  assert.equal(scale(1n, 3n), "33.33%");
  assert.equal(percent(33.33), "33,33 %");
  assert.equal(percent(0), "0,00 %");
  assert.equal(percent(null), "—");
});
