const dayMs = 86400000;

function single(q: URLSearchParams, key: string) {
  const values = q.getAll(key);

  return values.length === 1 ? values[0] : "";
}

function calendar(text: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return NaN;

  const ms = Date.parse(text + "T00:00:00Z");

  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(text) ? ms : NaN;
}

export function dates(q: URLSearchParams) {
  const delta = calendar(single(q, "to")) - calendar(single(q, "from"));

  return delta >= 0 && delta < 366 * dayMs;
}

export function utcRange(q: URLSearchParams) {
  if (!dates(q)) return null;

  const from = single(q, "start"),
    to = single(q, "end");
  const start = Date.parse(from),
    end = Date.parse(to);
  if (
    !(end > start && end - start <= 366 * dayMs) ||
    new Date(start).toISOString() !== from ||
    new Date(end).toISOString() !== to
  )
    return null;

  // Local midnight can fall on another UTC day, but is never more than 14 hours away.
  const offset1 = start - calendar(single(q, "from")),
    offset2 = end - calendar(single(q, "to")) - dayMs;
  if (Math.max(Math.abs(offset1), Math.abs(offset2)) > 14 * 3600000) return null;

  return { from, to };
}

export function normalized(q: URLSearchParams, period: { from?: string; to?: string }) {
  const p = new URLSearchParams(q);

  p.set("start", period.from ?? "");
  p.set("end", period.to ?? "");

  return p;
}

export function lastMonth(today: Date) {
  const start = new Date(today);

  start.setDate(start.getDate() - 29);
  const local = (d: Date) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");

  return { from: local(start), to: local(today) };
}
