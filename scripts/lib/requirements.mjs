import assert from "node:assert/strict";

export const idPattern = "[A-Z]{2,}-[0-9]{2}";
const valid = new RegExp(`^${idPattern}$`);

export function validateIds(ids) {
  const seen = new Set();

  for (const id of ids) {
    assert(valid.test(id), `Invalid requirement: ${id}`);
    assert(!seen.has(id), `Duplicate requirement: ${id}`);
    seen.add(id);
  }

  return ids;
}

export function group(id) {
  const prefix = id.split("-")[0];

  return (
    {
      BASE: "Этап 0",
      EV: "v3.0",
      NT: "v3.0",
      AN: "v3.1",
      SE: "v3.2",
      KUBE: "v4.0",
      PERF: "v5.0",
      OBS: "v5.0",
      RES: "v5.0",
    }[prefix] ?? "Ядро"
  );
}
