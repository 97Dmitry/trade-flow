// Both reports use local calendar dates; a day need not be 24 hours long.
export function readPeriod(p: URLSearchParams) {
  function read(name: string) {
    const text = p.get(name);
    if (!text) return undefined;

    const d = new Date(text + "T00:00");
    if (!Number.isFinite(+d)) return undefined;
    if (name === "to") d.setDate(d.getDate() + 1);

    return d.toISOString();
  }

  return { from: read("from"), to: read("to") };
}
