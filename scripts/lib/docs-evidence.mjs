import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import { registry } from "./docs-registry.mjs";
import { validateIds } from "./requirements.mjs";

export function checkKey(path, name) {
  return `${path}#${name}`;
}

// Только итоговые строки конкретного сценария. Для составных сценариев нужны все части.
function markers(key) {
  const line = `TF-CHECK ${key}`;

  switch (key) {
    case "tests/integration/auctions/golden.test.cjs#main":
      return [
        "BID-03 FIN-02 FIN-03 FIN-04 FIN-05 FAIL-01 IDEM-01: 6 шагов, 8 операций, 16 строк, 1 сделка",
        "LOT-01 LOT-02: версии, расписание, четыре границы времени и SETTLING",
        `${line}:replay`,
      ];
    case "tests/integration/failures/transaction-rollback.test.cjs#rollback":
      return [`${line}:RELEASE`, `${line}:outbox`];
    case "tests/integration/contracts/http.test.cjs#run":
      return [`AUTH-01: ${line}`];
    case "tests/integration/identity/invitations.test.cjs#checkInvitations":
    case "tests/integration/identity/access.test.cjs#checkAccess":
      return [`AUTH-02: ${line}`];
    case "tests/e2e/auction-round.mjs#exercise":
      return [
        "UI-01 BASE-04: 390, 768, 1440 px, учебные средства, клавиатура, ошибки и фокус",
        /^LIVE-01 IDEM-01: offline, восстановление \d+ мс, потерянный ответ повторён с прежним ключом$/,
        /^LIVE-02: пропуск версии, повтор, рестарт gateway, восстановление без последнего сигнала за \d+ мс$/,
        "LIVE-03: сумма в диалоге сохранена, автоматического повышения нет",
        "LIVE-03: закрытие офлайн, итог после возврата сети, приватность сигналов",
      ];
    default:
      return [line];
  }
}

export function bindings(command) {
  return registry.flatMap(([id, , , ...tests]) =>
    tests
      .filter((test) => test[2] === command)
      .map(([path, name, , pkg]) => ({
        id,
        name,
        go: path.endsWith(".go"),
        key: checkKey(pkg ?? path, name),
      })),
  );
}

export function goObserver(keys) {
  const packages = new Map();

  return {
    get observed() {
      return new Set(
        keys.filter((key) => {
          const [name, test] = key.split("#");
          const pkg = packages.get(name);
          if (!pkg?.passed || pkg.failed) return false;

          const parts = test.split("/");

          return parts.every((_, i) => pkg.tests.get(parts.slice(0, i + 1).join("/")) === "pass");
        }),
      );
    },
    accept(line) {
      if (!line.startsWith("{")) return;

      let event;

      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      const { Package: name, Test: test, Action: action } = event;
      if (!name || action === "output") return;

      if (action === "start" && !test && !packages.has(name)) {
        packages.set(name, { tests: new Map() });

        return;
      }

      const pkg = packages.get(name);
      if (!pkg) return;
      if (pkg.passed || action === "fail" || action === "start") pkg.failed = true;

      if (!test) {
        if (action === "pass") pkg.passed = true;
        if (action === "skip") pkg.failed = true;

        return;
      }

      const previous = pkg.tests.get(test);

      if (action === "run") {
        if (previous) pkg.failed = true;
        pkg.tests.set(test, action);
      }

      if (action === "pass" || action === "skip") {
        if (previous !== "run") pkg.failed = true;
        pkg.tests.set(test, action);
      }
    },
  };
}

export function observer(command) {
  const tests = bindings(command);
  const go = goObserver(tests.filter((test) => test.go).map((test) => test.key));
  const nodeTest = ["pnpm test", "pnpm arch:check", "pnpm events:check"].includes(command);
  const pending = new Map(
    tests
      .filter((test) => !test.go)
      .map(({ key, name }) => [
        key,
        nodeTest || key.startsWith("apps/search/test/") ? [name] : markers(key),
      ]),
  );
  const observed = new Set();

  return {
    get observed() {
      return new Set([...observed, ...go.observed]);
    },
    accept(line) {
      go.accept(line);
      const passed =
        nodeTest || command === "pnpm test:search"
          ? stripVTControlCharacters(line)
              .trim()
              .match(/^(?:✔ |ok \d+ - )(.+?)(?: \([\d.]+ms\))?$/)?.[1]
          : undefined;

      for (const [key, parts] of pending) {
        const value = nodeTest || key.startsWith("apps/search/test/") ? passed : line;
        const index = parts.findIndex((part) =>
          typeof part === "string" ? part === value : part.test(value),
        );
        if (index < 0) continue;
        parts.splice(index, 1);
        if (!parts.length) observed.add(key);
      }
    },
  };
}

export function passRecord(fact, revision, command, ids) {
  validateIds(ids);
  assert(fact?.code === 0 && !fact.error && !fact.signal, `Нет успеха: ${command}`);
  assert.equal(fact.revision, revision, "Другая версия исходников");
  assert.equal(fact.command, command);
  assert(Array.isArray(fact.observed) && ids.length);
  const checks = bindings(command);
  const keys = new Set();

  for (const id of ids) {
    const required = checks.filter((check) => check.id === id);

    assert(required.length, `Unknown check: ${id} ${command}`);

    for (const { key } of required) {
      assert(fact.observed.includes(key), `Нет отметки: ${command} ${id} ${key}`);
      keys.add(key);
    }
  }

  return [
    "TF-RUN",
    revision,
    command,
    fact.environment,
    "pass",
    ids.join(" "),
    JSON.stringify([...keys]),
  ].join(" | ");
}
