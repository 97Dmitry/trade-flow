import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { checkExample } from "../../scripts/lib/check-example.mjs";
import { plan, requireChecks } from "../../scripts/lib/platform.mjs";
import { analyticsServices } from "../../scripts/lib/analytics-services.mjs";
import { prepareConfig } from "../../scripts/lib/search-node.mjs";
import { searchGeneration, searchServices } from "../../scripts/lib/search-services.mjs";
import { search } from "../../scripts/search.mjs";
import { analytics } from "../../scripts/analytics.mjs";

test("EV-09: CLI показывает границу утраченной партиции и скрывает посторонний текст", async () => {
  const { eventFailure } = await import("../../apps/cli/dist/commands/event-failure.js");
  const topic = "tradeflow.auctions.v1.recovery.analytics:2";
  const lost = `RANGE_LOST ${topic} next=49 range=[50,9007199254740993]`;

  for (const message of [
    lost,
    `MISSING_OFFSET ${topic}`,
    "UNPROVEN_PROGRESS tradeflow.search-documents.v1:0",
    "GENERATION_REGRESSION tradeflow.settlements.v1:1",
    "TOPIC_RECREATED",
  ])
    assert.equal(eventFailure(message), message);

  for (const message of [
    `${lost}\n`,
    `${lost} payload`,
    lost.replace("49", "0x31"),
    lost.replace("49", "9".repeat(20)),
    lost.replace(topic, "credentials:0"),
    `MISSING_OFFSET ${topic} name`,
    `MISSING_OFFSET ${topic.replace("analytics", "search")}`,
    "postgresql://user:password@postgres",
  ])
    assert.equal(eventFailure(message), "EVENT_OPERATION_FAILED");
});

test("AN-06: CLI проверяет диагностику Go и скрывает повреждённый ответ", async () => {
  const { reconciliation } = await import("../../apps/cli/dist/commands/reconciliation.js");
  const fixture = readFileSync(
    "apps/analytics/internal/clickhouse/testdata/mismatch.json",
    "utf8",
  ).trim();
  const record = JSON.parse(fixture);
  const sample = JSON.stringify(record);
  const output = [];
  const call = (stderr, rest = {}) =>
    reconciliation({ status: 1, stdout: "", stderr, ...rest }, (line) => output.push(line));

  assert.throws(() => call(sample + "\n"), /ANALYTICS_MISMATCH/);
  assert.deepEqual(output, [sample]);
  const secret = "TF_SENSITIVE_CONTROL_EXAMPLE";
  for (const details of [
    [...record.details, ...record.details],
    ["bid:00000000-0000-0000-0000-000000000000"],
    ["control:activity:2023-02-29:92bc13fa-04ea-4b66-b75b-c193effb2f5b"],
    ["control:turnover:2025-13:tools"],
    ["control:turnover:2025-02-30:tools"],
    ["control:turnover:2025-01:" + "x".repeat(65)],
    ["control:turnover:2025-01:tools\n" + secret],
    ["control:arbitrary:" + secret],
    [...record.details].reverse(),
  ])
    assert.throws(() => call(JSON.stringify({ ...record, details })), /ANALYTICS_PROTOCOL/);

  for (const stderr of [
    secret,
    sample + "\n" + secret,
    sample.slice(0, -1),
    "x".repeat(2049),
    JSON.stringify({ ...record, payload: secret }),
    JSON.stringify({ ...record, gaps: -1 }),
    JSON.stringify({ ...record, conflicts: 1.5 }),
    JSON.stringify({ ...record, truncated: true }),
  ])
    assert.throws(() => call(stderr), /ANALYTICS_PROTOCOL/);
  assert.throws(() => call(secret, { status: null, signal: "SIGKILL" }), /ANALYTICS_UNAVAILABLE/);
  assert.throws(() => call(secret, { error: { code: "ETIMEDOUT" } }), /ANALYTICS_TIMEOUT/);
  assert.throws(() => call("", { status: 0, stdout: secret }), /ANALYTICS_PROTOCOL/);
  assert.deepEqual(output, [sample]);
});
import { replacementArgs } from "../../scripts/lib/replace.mjs";
import { definition } from "../../scripts/lib/stack.mjs";

test("Совместимый запуск: автономные режимы проверяются вместе с параметрами Compose", () => {
  const example = readFileSync(".env.example", "utf8");
  const compose = readFileSync("infra/docker-compose.yml", "utf8");

  assert.doesNotThrow(() => checkExample(example, compose));

  for (const key of [
    "KAFKA_RELAY_ENABLED",
    "NOTIFICATION_TRANSPORT",
    "ANALYTICS_ENABLED",
    "CATALOG_ENGINE",
  ]) {
    assert.throws(() => checkExample(example.replace(`${key}=`, `${key}=bad-`), compose));
    assert.throws(() => checkExample(example.replace(`${key}=`, `# ${key}=`), compose));
  }

  assert.throws(() => checkExample(example.replace("LOGIN_LIMIT=", "# LOGIN_LIMIT="), compose));
  assert.throws(() => checkExample(`${example}\nPROXY_PORT=8080`, compose));
  assert.throws(() => checkExample(`${example}\nCATALOG_ENGINE=postgres`, compose));
  assert.throws(() => checkExample(`${example}\nMISSPELLED_OPTION=true`, compose));
});

test("v4.0: Helm, GitOps и отдельные профили требуют свидетельств на одной версии", () => {
  const commands = plan("4.0");
  const checks = requireChecks("4.0", commands);

  assert.deepEqual(commands.slice(0, -5), plan("3.2"));
  assert.deepEqual([...checks.get("k8s:check")], ["KUBE-01", "KUBE-09", "KUBE-11"]);
  assert.deepEqual([...checks.get("k8s:test:headlamp")], ["KUBE-11"]);
  assert.equal(checks.get("k8s:test:core").size, 7);
  assert.deepEqual([...checks.get("k8s:test:gitops")], ["KUBE-09", "KUBE-11"]);
  assert.deepEqual([...checks.get("k8s:test:profiles")], ["KUBE-10"]);
  assert.throws(() =>
    requireChecks(
      "4.0",
      commands.filter((c) => c !== "k8s:test:gitops"),
    ),
  );
});

test("Каталог: отдельные полномочия индексаторов, проверенный режим и зависимости профиля", () => {
  const known = ["g0001", "g0002"];
  const state = { known, active: known[0], engine: "opensearch" };
  const services = searchServices(state);

  for (const id of known) {
    const service = services["search-indexer-" + id];

    assert.equal(service.environment.SEARCH_USER, "tf_writer_" + id);
    assert.equal(service.environment.SEARCH_PASSWORD, "${TF_WRITER_" + id + ":?}!Aa7");
    assert.doesNotMatch(
      JSON.stringify(service),
      /DATABASE_URL|ADMIN_PASSWORD|OPERATOR_DB|SEARCH_API_KEY|SEARCH_STATUS_KEY|SEARCH_CURSOR_KEY/,
    );
  }

  assert.throws(() => searchServices({ ...state, active: null }));
  for (const id of ["g001", "g00001", "g1234567", "../secret"])
    assert.throws(() => searchGeneration(id));
  const full = definition("full");
  for (const profile of ["analytics", "search", "events"])
    for (const file of definition(profile).files) assert(full.files.includes(file));
  assert.deepEqual(full.profiles, []);
  assert.equal(requireChecks("3.2", plan("3.2")).get("test:search").size, 8);
  assert.equal(requireChecks("3.2", plan("3.2")).get("search:evaluate").size, 1);
});

test("DEV-01: локальный Compose подключает отдельный CLI только по флагу", () => {
  for (const profile of ["events", "search", "analytics", "full"]) {
    const ordinary = definition(profile, true);
    const enabled = definition(profile, true, true);

    assert(!ordinary.files.includes("infra/devtools.yml"));
    assert.deepEqual(enabled.files, [...ordinary.files, "infra/devtools.yml"]);
  }

  const { services } = parse(readFileSync("infra/devtools.yml", "utf8"));

  assert.deepEqual(Object.keys(services).sort(), ["devtools", "proxy", "web"]);
  assert.deepEqual(services.devtools.command, ["devtools"]);
  assert.equal(services.devtools.ports, undefined);
  assert.match(services.devtools.environment.DATABASE_URL, /\/\/tradeflow_app:/);
  assert.equal(services.web.environment.DEVTOOLS_ENABLED, "true");
  assert.match(services.proxy.volumes[0], /devtools\.conf:ro$/);
});

test("SE-05: OpenSearch отклоняет доступный группе ключ узла и символьную ссылку", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tf-search-config-"));
  const key = join(dir, "node-key.pem");

  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["ca.pem", "node.pem", "node-key.pem"])
    writeFileSync(join(dir, name), "fixture", { mode: 0o600 });
  chmodSync(key, 0o640);
  assert.throws(() => prepareConfig(dir, []), /Небезопасный файл OpenSearch: node-key\.pem/);
  chmodSync(key, 0o600);
  symlinkSync(key, join(dir, "users.yml"));
  assert.throws(() => prepareConfig(dir, []), /Небезопасный файл OpenSearch: users\.yml/);
});

test("SE-05: Compose передаёт клиентам поиска только сертификат CA", () => {
  const { services } = parse(readFileSync("infra/search.yml", "utf8"), { merge: true });
  const indexers = searchServices({ known: ["g0001"], active: null, engine: "postgres" });
  const config = "search-config:/usr/share/opensearch/config";

  assert(services.opensearch.volumes.includes(`${config}:ro`));
  assert.equal(services["search-config"].network_mode, "none");
  assert.deepEqual(services["search-config"].cap_drop, ["ALL"]);
  assert.deepEqual(services["search-config"].volumes, [
    config,
    "search-ca:/usr/share/opensearch/data",
  ]);

  for (const name of [
    "search",
    "search-bootstrap",
    "search-verify",
    "search-import",
    "search-indexer-g0001",
  ]) {
    const client = services[name] ?? indexers[name];

    assert.equal(client.environment.SEARCH_CA, "/tls/ca.pem");
    assert.deepEqual(
      client.volumes.filter((v) => v !== "search-import:/incoming:ro"),
      ["search-ca:/tls:ro"],
    );
  }
});

test("Каталог: отказ при догоне сохраняет работающий обработчик без переноса alias", () => {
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
  assert(!calls.some((a) => a[0] === "stop"));
  assert(!calls.some((a) => a.includes("--activate")));
});

test("SE-08: после обрыва до сохранения активного поколения повтор использует прежний ID", () => {
  let saved = {
    known: ["g0001", "g0002"],
    active: "g0001",
    previous: null,
    sources: { g0001: { archive: "a", hash: "a" }, g0002: { archive: "b", hash: "b" } },
  };
  const operations = [];

  const attempt = (crash) => {
    const s = {
      search: structuredClone(saved),
      save() {
        if (crash && this.search.active === "g0002") throw Error("INTERRUPTED");
        saved = structuredClone(this.search);
      },
      compose(args) {
        if (args[0] === "ps") return "0";

        if (args.includes("--activate")) {
          assert.ok(args.includes("--live"), "переключение при работающих торгах");
          operations.push(args[args.indexOf("--operation") + 1]);
        }

        return "{}";
      },
    };

    search(s, "switch", "g0002");
  };

  assert.throws(() => attempt(true), /INTERRUPTED/);
  assert.equal(saved.active, "g0001");
  assert.match(saved.pending?.id ?? "", /^[a-f0-9-]{36}$/);
  attempt(false);
  assert.equal(operations[0], operations[1]);
  assert.equal(saved.active, "g0002");
  assert.equal(saved.previous, "g0001");
  assert.equal(saved.pending, undefined);
});

test("SE-08: отзыв намерения требует своего UUID и доказанного отсутствия эффекта", () => {
  const id = "ec4ab55b-d5bc-4cef-aa77-e91f3c1b6d33";
  const pending = { id, from: "g0001", to: "g0002" };
  const state = { known: ["g0001", "g0002", "g0003"], active: "g0001", pending };
  let uncertain = true;
  const stack = {
    search: state,
    save() {},
    compose(args) {
      assert(args.includes("--withdraw") && args.includes(id));
      if (uncertain) throw Error("EFFECT_POSSIBLE");

      return JSON.stringify({ id, phase: "abandoned" });
    },
  };
  const options = replacementArgs(["--generation", "g0002", "--operation", id, "--abandon"]);

  assert.throws(() => search(stack, "replace", { ...options, to: "g0003" }), /UUID/);
  assert.throws(() => search(stack, "replace", { ...options, id: id.replace("e", "f") }), /UUID/);
  assert.throws(() => search(stack, "replace", options), /EFFECT_POSSIBLE/);
  assert.deepEqual(state.pending, pending);
  uncertain = false;
  search(stack, "replace", options);
  assert.equal(state.pending, undefined);
  assert.equal(state.active, "g0001");
});

test("SE-08: пересмотр требует исходного pending и не подтверждает новый хеш", () => {
  const id = "ec4ab55b-d5bc-4cef-aa77-e91f3c1b6d33";
  const hash = "a".repeat(64);
  const request = replacementArgs([
    "--generation",
    "g0002",
    "--operation",
    id,
    "--plan",
    hash,
    "--revise",
  ]);
  const state = { known: ["g0001", "g0002"], active: "g0001" };
  const calls = [];
  const s = {
    search: state,
    save() {},
    compose(args) {
      calls.push(args[args.indexOf("--replace") + 1]);

      return JSON.stringify({
        id,
        previousHash: hash,
        hash: "b".repeat(64),
        revision: 2,
        from: "tf.local.search.g0001",
        to: "tf.local.search.g0002",
        next: "apply",
      });
    },
  };

  assert.throws(() => search(s, "replace", request), /намерение/);
  state.pending = { id, from: "g0001", to: "g0002", hash };
  state.active = "g0002";
  assert.throws(() => search(s, "replace", request), /намерение/);
  state.active = "g0001";
  const revised = search(s, "replace", request);

  assert.equal(state.active, "g0001");
  assert.equal(state.pending.hash, revised.hash);
  assert.equal(state.pending.revision, 2);
  assert.deepEqual(calls, ["revise"]);
  assert.throws(() => search(s, "replace", { ...request, action: "apply" }), /намерение/);
});

test("AN-06: повтор замены после обрыва перезапуска читателя", () => {
  const preview = replacementArgs(["--generation", "g0002", "--preview"]);
  const apply = { ...preview, hash: "a".repeat(64), action: "apply" };
  let saved = { known: ["g0001", "g0002"], active: "g0001" };
  const routes = [];
  const attempt = (crash) =>
    analytics(
      {
        analytics: structuredClone(saved),
        save() {
          saved = structuredClone(this.analytics);
        },
        compose(args) {
          if (args[0] === "up") {
            if (args.includes("api")) routes.push(saved.active);
            if (crash && saved.active === "g0002") throw Error("RESTART_FAILED");

            return;
          }

          assert(args.includes("--live") && args.includes(apply.id));
          assert.equal(args[args.indexOf("--plan") + 1], apply.hash);
          if (args.includes("preview"))
            return JSON.stringify({
              id: apply.id,
              hash: apply.hash,
              from: "tf.local.analytics.g0001",
              to: "tf.local.analytics.g0002",
            });
          assert.equal(saved.pending.id, apply.id);
          assert(args.includes(apply.hash));

          return JSON.stringify({ id: apply.id, phase: "committed" });
        },
      },
      "replace",
      apply,
    );

  assert.throws(() => attempt(true), /RESTART_FAILED/);
  assert.equal(saved.pending.id, apply.id);
  attempt(false);
  assert.deepEqual(routes, [null, "g0002", "g0002"]);
  assert.equal(saved.active, "g0002");
  assert.equal(saved.pending, undefined);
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
