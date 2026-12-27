import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCatalogSelector } from "../lib/catalog-selection.mjs";

const ids = Array.from({ length: 10000 }, (_, i) => i);
const vus = 50;
const seed = 438;

test("F4: запрос подготовки не ограничивает каталог первыми 100 ID", () => {
  const source = readFileSync(new URL("../fixture.cjs", import.meta.url), "utf8");
  const query = source.match(/\bFROM\s+items\b[^`]*/i);

  assert(query);
  assert.doesNotMatch(query[0], /\bLIMIT\s+100\b/i);
  assert.throws(() => createCatalogSelector(ids.slice(0, 100), 0, vus, seed), /10000/);
  assert.throws(() => createCatalogSelector(Array(10000).fill(1), 0, vus, seed), /distinct/);
});

function sample(vu, key = seed) {
  const next = createCatalogSelector(ids, vu, vus, key);
  const cards = [];
  const counts = { list: 0, search: 0, card: 0 };

  for (let i = 0; i < 180; i++) {
    const { kind, id } = next(i);

    counts[kind]++;

    if (kind === "card") {
      assert(Number.isInteger(id) && id >= 0 && id < ids.length);
      cards.push(id);
    }
  }

  assert.deepEqual(counts, { list: 72, search: 18, card: 90 });

  return cards;
}

test("F4: обе чётности и равномерное покрытие десяти частей каталога", () => {
  const cards = Array.from({ length: vus }, (_, i) => sample(i)).flat();

  assert.equal(new Set(cards.map((id) => id % 2)).size, 2);
  const buckets = Array(10).fill(0);
  for (const id of cards) buckets[Math.floor(id / 1000)]++;
  assert(
    buckets.every((count) => count >= 350 && count <= 550),
    buckets.join(", "),
  );
});

test("F4: seed воспроизводим, уникальные ID разных VU можно складывать", () => {
  assert.deepEqual(sample(0), sample(0));
  assert.notDeepEqual(sample(0), sample(0, seed + 1));
  const seen = new Set();

  for (let vu = 0; vu < vus; vu++) {
    const next = createCatalogSelector(ids, vu, vus, seed);
    const local = new Set();

    for (let i = 0; i < 10000; i++) {
      const { kind, id } = next(i);
      if (kind === "card") local.add(id);
    }

    assert.equal(local.size, ids.length / vus);

    for (const id of local) {
      assert(!seen.has(id));
      seen.add(id);
    }
  }

  assert.equal(seen.size, ids.length);
});
