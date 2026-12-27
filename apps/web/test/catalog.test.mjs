import assert from "node:assert/strict";
import test from "node:test";
import { minor } from "../src/shared/lib/money.ts";
import { catalogParams } from "../src/views/marketplace/model/catalog-params.ts";

test("SE-06: пустая релевантность сбрасывает только исходный курсор", async () => {
  const { catalogLocation } = await import("../src/views/marketplace/model/catalog-params.ts");

  for (const empty of ["", "q=+%20&"]) {
    const url = catalogLocation(`${empty}org=c&city=Омск&sort=relevance&cursor=old`);

    assert.deepEqual(Object.fromEntries(url), { org: "c", city: "Омск", sort: "ending_soon" });

    for (const cursor of ["next", "third"]) {
      url.set("cursor", cursor);
      assert.equal(catalogLocation(url.toString()).toString(), url.toString());
      assert.equal(catalogParams(url.toString(), minor).cursor, cursor);
    }
  }
});

test("SE-01: прямая ссылка сохраняет релевантность, очистка снимает курсор", () => {
  const p = catalogParams("q=+серверы+++R+740+&sort=relevance&cursor=abc", minor);

  assert.equal(p.q, "серверы R 740");
  assert.equal(p.sort, "relevance");
  assert.equal(p.cursor, "abc");
  const empty = catalogParams("q=+&sort=relevance&cursor=abc", minor);

  assert.deepEqual(empty, catalogParams("", minor));
  assert.equal(catalogParams("q=R740", minor).sort, "ending_soon");
});

test("Каталог: фильтры URL одинаково читаются без браузера, org остаётся вне query API", () => {
  const url = new URLSearchParams({
    org: "company",
    q: "  станок ",
    city: "Москва",
    phase: "LIVE",
    category: "tools",
    min: "0",
    max: "100000,01",
    sort: "price_desc",
    cursor: "+/==",
  });

  assert.deepEqual(catalogParams(url.toString(), minor), {
    q: "станок",
    city: "Москва",
    phase: "LIVE",
    category: "tools",
    minPriceMinor: "0",
    maxPriceMinor: "10000001",
    sort: "price_desc",
    cursor: "+/==",
  });
});

test("Каталог: неверные диапазоны блокируют запрос, равные границы включены", () => {
  for (const query of ["min=-1", "max=1.234", "min=10&max=9.99", "min=0.01&max=0"]) {
    assert.equal(catalogParams(query, minor), null);
  }

  const filters = catalogParams("min=9,99&max=9.99", minor);

  assert.equal(filters.minPriceMinor, "999");
  assert.equal(filters.maxPriceMinor, filters.minPriceMinor);
});

test("Каталог: фильтр закрытых фаз и неизвестная сортировка не уходят в API", () => {
  const filters = catalogParams("phase=DRAFT&sort=invalid&q=+&min=&max=", minor);

  assert.deepEqual(filters, catalogParams("", minor));
  assert.equal(filters.sort, "ending_soon");
  assert.equal(filters.phase, undefined);
});
