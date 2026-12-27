import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { date, useDateFormatter } from "../src/shared/lib/date.ts";

const instant = "2026-12-31T21:30:00.000Z";

function Timestamp() {
  const format = useDateFormatter();

  return format(instant);
}

for (const [zone, day, expected] of [
  ["UTC", "2026-12-31", "31.12.2026, 21:30:00 UTC+00:00"],
  ["Europe/Moscow", "2027-01-01", "01.01.2027, 00:30:00 UTC+03:00"],
  ["Asia/Kathmandu", "2027-01-01", "01.01.2027, 03:15:00 UTC+05:45"],
]) {
  test(`Дата операции в пределах местных суток: ${zone}`, (t) => {
    const previous = process.env.TZ;

    t.after(() => {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    });
    process.env.TZ = zone;
    const from = new Date(`${day}T00:00`);
    const to = new Date(from);

    to.setDate(to.getDate() + 1);
    assert.ok(from <= Date.parse(instant) && Date.parse(instant) < to);
    assert.equal(date(instant), expected);
    assert.equal(date(null), "—");
    assert.equal(renderToString(createElement(Timestamp)), "2026-12-31 21:30:00 UTC");
  });
}
