import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { observer, passRecord, goObserver } from "../../scripts/lib/docs-evidence.mjs";

const revision = `sha256:${"a".repeat(64)}`;
const integration = "pnpm test:integration";
const smoke = "pnpm test:smoke";

test("BASE-07: события обычного и race-прогона Go различают pass, skip и fail", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "tf-go-events-"));

  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pkg = "example.invalid/receipt";

  writeFileSync(join(cwd, "go.mod"), `module ${pkg}\n\ngo 1.24\n`);
  writeFileSync(
    join(cwd, "receipt_test.go"),
    `package receipt
import ("testing"; "os")
func TestReceipt(t *testing.T) {
 t.Run("value", func(t *testing.T) {
   switch os.Getenv("OUTCOME") { case "skip": t.Skip(); case "fail": t.Fail() }
 })
}`,
  );
  const key = `${pkg}#TestReceipt/value`;

  for (const outcome of ["pass", "race", "skip", "fail"]) {
    const child = spawnSync(
      "go",
      ["test", "-json", "-count=1", ...(outcome === "race" ? ["-race"] : []), "."],
      {
        cwd,
        encoding: "utf8",
        timeout: 120000,
        env: {
          ...process.env,
          GOWORK: "off",
          GOPROXY: "off",
          GOTOOLCHAIN: "local",
          OUTCOME: outcome,
        },
      },
    );

    assert.equal(child.status, outcome === "fail" ? 1 : 0, child.stderr || child.stdout);
    const check = goObserver([key]);
    for (const line of child.stdout.split("\n")) check.accept(line);
    assert.deepEqual([...check.observed], ["pass", "race"].includes(outcome) ? [key] : []);
  }
});
test("BASE-07: Go требует успеха пакета, теста и каждого обязательного подтеста", () => {
  const pkg = "example.invalid/decoder";
  const keys = ["TestDecode", "TestDecode/id", "TestDecode/time"].map((name) => `${pkg}#${name}`);
  const event = (Action, Test) => JSON.stringify({ Package: pkg, Action, Test });
  const rows = [
    event("start"),
    event("run", "TestDecode"),
    event("run", "TestDecode/id"),
    event("pass", "TestDecode/id"),
    event("run", "TestDecode/time"),
    event("pass", "TestDecode/time"),
    event("pass", "TestDecode"),
    event("pass"),
  ];

  function read(input) {
    const check = goObserver(keys);
    for (const line of input) check.accept(line);

    return [...check.observed];
  }

  assert.deepEqual(read(rows), keys);
  for (const missing of rows) assert.notDeepEqual(read(rows.filter((r) => r !== missing)), keys);
  for (const wrong of [
    [],
    ["ok TestDecode"],
    [...rows, event("fail")],
    rows.map((r) => r.replace(pkg, "example.invalid/other")),
    rows.map((r) => r.replace('"pass"', '"skip"')),
  ])
    assert.deepEqual(read(wrong), []);
  assert.deepEqual(
    read(rows.map((row) => JSON.stringify({ Package: pkg, Action: "output", Output: row }))),
    [],
  );
});
const golden = [
  "BID-03 FIN-02 FIN-03 FIN-04 FIN-05 FAIL-01 IDEM-01: 6 шагов, 8 операций, 16 строк, 1 сделка",
  "LOT-01 LOT-02: версии, расписание, четыре границы времени и SETTLING",
  "TF-CHECK tests/integration/auctions/golden.test.cjs#main:replay",
];
const rollback = ["RELEASE", "outbox"].map(
  (point) => `TF-CHECK tests/integration/failures/transaction-rollback.test.cjs#rollback:${point}`,
);

function fact(lines, command = integration) {
  const checks = observer(command);

  lines.forEach(checks.accept);

  return { command, environment: "Linux", revision, code: 0, observed: [...checks.observed] };
}

test("FAIL-01: golden и обе точки rollback обязательны в одном запуске", () => {
  const record = (result) => passRecord(result, revision, integration, ["FAIL-01"]);
  const all = [...golden, ...rollback];

  for (const missing of all) {
    const partial = all.filter((line) => line !== missing);

    assert.throws(
      () => record(fact([...partial, ...partial, "FAIL-01: ok", `${missing} # SKIP`])),
      /Нет отметки/,
    );
  }

  assert.throws(() => record(fact(golden)), /transaction-rollback/);
  assert.throws(() => record(fact(rollback)), /golden/);
  assert.throws(() => record({ ...fact(all), observed: ["FAIL-01"] }), /Нет отметки/);
  assert.throws(() => record({ ...fact(all), revision: "other" }), /Другая версия/);
  assert.throws(() => record({ ...fact(all), code: 1 }), /Нет успеха/);
  assert.throws(() => record({ ...fact(all), signal: "SIGTERM" }), /Нет успеха/);
  assert.match(
    record(fact(all)),
    /golden\.test\.cjs#main.*transaction-rollback\.test\.cjs#rollback/,
  );
});

test("FIN-01: сверка, запрет изменения истории и проверка прикладной роли раздельны", () => {
  const posting = "TF-CHECK tests/integration/ledger/posting.test.cjs#checkPosting";
  const reconciliation = "TF-CHECK tests/integration/ledger/reconciliation.test.cjs#main";
  const role = "TF-CHECK tests/integration/database/role.test.cjs#verify";
  const record = (lines, command = integration) =>
    passRecord(fact(lines, command), revision, command, ["FIN-01"]);

  assert.throws(() => record([reconciliation, role]), /checkPosting/);
  assert.throws(() => record([posting, ...golden]), /reconciliation/);
  assert.throws(
    () => record([posting, reconciliation, "TF-CHECK scripts/restore.mjs#verifyRestore"], smoke),
    /role\.test/,
  );
  assert.match(record([posting, reconciliation]), /checkPosting/);
  assert.match(record([role], smoke), /role\.test/);
});

test("AUTH-02: общий результат HTTP не заменяет проверку доступа и приглашений", () => {
  const lines = [
    "AUTH-01: TF-CHECK tests/integration/contracts/http.test.cjs#run",
    "AUTH-02: TF-CHECK tests/integration/identity/access.test.cjs#checkAccess",
    "AUTH-02: TF-CHECK tests/integration/identity/invitations.test.cjs#checkInvitations",
  ];
  const record = (input) => passRecord(fact(input), revision, integration, ["AUTH-02"]);

  for (const missing of lines) {
    assert.throws(
      () => record(["AUTH-02: ok", ...lines.filter((line) => line !== missing)]),
      /Нет отметки/,
    );
  }

  assert.match(record(lines), /checkInvitations.*checkAccess/);
});

test("Только точное название успешного node:test подтверждает LOT-03", () => {
  const title = "LOT-03: 31, 30, 8 секунд и жёсткая граница";
  const record = (line) => passRecord(fact([line], "pnpm test"), revision, "pnpm test", ["LOT-03"]);

  for (const line of [
    `ok 2 - ${title} # SKIP`,
    `ok 1 - ${title} # TODO`,
    `not ok 1 - ${title}`,
    `✔ ${title} другой`,
    title,
  ]) {
    assert.throws(() => record(line), /Нет отметки/);
  }

  assert.match(record(`✔ ${title} (0.42ms)`), /trading.test.cjs/);
  assert.match(record(`  \x1b[32m✔ ${title} \x1b[90m(0.42ms)\x1b[39m`), /trading.test.cjs/);
  assert.match(record(`ok 1 - ${title}`), /trading.test.cjs/);
});
