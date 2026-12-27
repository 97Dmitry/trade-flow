import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { plan, requireChecks } from "../../scripts/lib/platform.mjs";
import { analyticsServices } from "../../scripts/lib/analytics-services.mjs";
import { searchGeneration, searchServices } from "../../scripts/lib/search-services.mjs";
import { search } from "../../scripts/search.mjs";
import { definition } from "../../scripts/lib/stack.mjs";

test("Каталог: отдельные полномочия индексаторов, проверенный режим и зависимости профиля", () => {
  const known = ["g0001", "g0002"];
  const state = { known, active: known[0], engine: "opensearch" };
  const services = searchServices(state, "/pki");

  for (const id of known) {
    const service = services["search-indexer-" + id];

    assert.equal(service.environment.SEARCH_USER, "tf_writer_" + id);
    assert.equal(service.environment.SEARCH_PASSWORD, "${TF_WRITER_" + id + ":?}!Aa7");
    assert.doesNotMatch(
      JSON.stringify(service),
      /DATABASE_URL|ADMIN_PASSWORD|OPERATOR_DB|SEARCH_API_KEY|SEARCH_STATUS_KEY|SEARCH_CURSOR_KEY/,
    );
  }

  assert.throws(() => searchServices({ ...state, active: null }, "/pki"));
  for (const id of ["g001", "g00001", "g1234567", "../secret"])
    assert.throws(() => searchGeneration(id));
  const full = definition("full");
  for (const profile of ["analytics", "search", "events"])
    for (const file of definition(profile).files) assert(full.files.includes(file));
  assert.deepEqual(full.profiles, []);
  assert.equal(requireChecks("3.2", plan("3.2")).get("test:search").size, 8);
  assert.equal(requireChecks("3.2", plan("3.2")).get("search:evaluate").size, 1);
});

test("Каталог: отказ при догоне возвращает старый обработчик без переноса alias", () => {
  const calls = [];
  const s = {
    search: {
      known: ["g0001", "g0002"],
      active: "g0001",
      sources: { g0002: { archive: "local", hash: "checked" } },
    },
    compose(args) {
      calls.push(args);
      if (args[0] === "ps") return "0";
      if (args.includes("events:fence")) throw Error("LOST_RANGE");
    },
  };

  assert.throws(() => search(s, "switch", "g0002"), /LOST_RANGE/);
  assert.equal(s.search.active, "g0001");
  assert.deepEqual(calls.at(-1), ["start", "search-indexer-g0001"]);
  assert(!calls.some((a) => a.includes("--activate")));
});

test("Смена поколения меняет адрес чтения, обе группы остаются, доступы разделены", () => {
  const known = ["g0001", "g0002"];
  const spec = analyticsServices({ known, active: "g0002" });

  assert.equal(spec.api.environment.ANALYTICS_URL, "http://analytics-api-g0002:8090");

  for (const id of known) {
    const api = spec["analytics-api-" + id],
      consumer = spec["analytics-consumer-" + id];

    assert.equal(api.environment.CH_USER, "reader");
    assert.equal(consumer.environment.CH_USER, "writer");
    assert(!("KAFKA_PASSWORD" in api.environment));
    assert(!("ANALYTICS_KEY" in consumer.environment));
    assert.doesNotMatch(JSON.stringify([api, consumer]), /DATABASE_URL|DDL_PASSWORD|OPERATOR_DB/);
  }

  assert.deepEqual(analyticsServices({ known, active: null }).api.environment, {
    ANALYTICS_ENABLED: "false",
  });
  assert.throws(() => analyticsServices({ known, active: "g0003" }));
  assert.throws(() => analyticsServices({ known: ["../secret"], active: null }));
  assert.equal(requireChecks("3.1", plan("3.1")).get("test:analytics").size, 8);
});

test("BASE-08: версия, профиль и обязательные команды проверяются до старта стенда", () => {
  const core = plan("0");

  for (const required of [
    "test:integration",
    "demo:proof",
    "test:smoke",
    "test:e2e",
    "test:load",
  ]) {
    assert(core.includes(required));
    assert.throws(() =>
      requireChecks(
        "0",
        core.filter((c) => c !== required),
      ),
    );
  }

  assert.throws(() => plan("9.7"));

  for (const args of [
    [],
    ["--through", "unknown"],
    ["--smoke", "private"],
    ["--through", "0", "--skip"],
  ]) {
    const result = spawnSync(process.execPath, ["scripts/platform.mjs", ...args], {
      encoding: "utf8",
    });

    assert.equal(result.status, 2);
    assert.match(result.stderr, /blocked/);
  }
});
