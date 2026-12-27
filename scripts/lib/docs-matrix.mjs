import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { parse } from "@babel/parser";
import { checkKey } from "./docs-evidence.mjs";
import { group, idPattern, validateIds } from "./requirements.mjs";

const criteria = "specs/acceptance.md";

function requirements(source) {
  const ids = new Set();
  const format = new RegExp(
    `^(?:- (FIN-\\d{2})\\. .+|\\| (${idPattern}) \\| [^|]+ \\| [^|]+ \\|)$`,
  );

  for (const line of source.split("\n")) {
    const text = line.replace(/<a id="[^"]+"><\/a>/g, "");
    const match = text.match(format);
    if (line.startsWith('| <a id="')) assert(match, `Invalid requirement row: ${line}`);
    if (!match) continue;

    const id = match[1] ?? match[2];

    assert(!ids.has(id), `Duplicate requirement: ${id}`);
    assert.equal(Boolean(match[1]), id.startsWith("FIN-"), `Invalid format: ${id}`);
    assert(line.includes(`<a id="${id.toLowerCase()}"></a>${id}`), `Missing anchor: ${id}`);
    ids.add(id);
  }

  assert(ids.size, "Empty specification");
  assert.deepEqual(
    ids,
    new Set(source.match(new RegExp(`\\b${idPattern}\\b`, "g"))),
    `Check IDs in ${criteria}`,
  );

  return ids;
}

function hasAssertion(node) {
  if (!node?.type) return false;

  if (node.type === "CallExpression") {
    const target = node.callee;
    if (target.name === "assert" || target.object?.name === "assert") return true;
  }

  return Object.values(node).some((child) =>
    Array.isArray(child) ? child.some(hasAssertion) : hasAssertion(child),
  );
}

function declarations(source, file) {
  const { program } = parse(source, {
    sourceFilename: file,
    sourceType: "unambiguous",
    plugins: ["decorators-legacy", "typescript", ...(file.endsWith("x") ? ["jsx"] : [])],
  });
  const symbols = new Map();

  for (const statement of program.body) {
    const node = statement.declaration ?? statement;
    if (node.type === "FunctionDeclaration") symbols.set(node.id.name, node);

    if (node.type === "ClassDeclaration") {
      symbols.set(node.id.name, node);

      for (const member of node.body.body) {
        if (member.type === "ClassMethod")
          symbols.set(`${node.id.name}.${member.key.name}`, member);
      }
    }

    const expr = node.expression;

    if (expr?.type === "AssignmentExpression" && expr.left.object?.name === "exports") {
      if (["FunctionExpression", "ArrowFunctionExpression"].includes(expr.right.type)) {
        symbols.set(expr.left.property.name, expr.right);
      }
    }

    if (expr?.type === "CallExpression" && expr.callee.name === "test") {
      const title = expr.arguments[0]?.value;
      if (typeof title === "string") symbols.set(title, expr);
    }
  }

  return { symbols, source };
}

function goIndex(read, entries) {
  const files = new Map();

  for (const [, , , ...tests] of entries) {
    for (const [file, , , pkg] of tests) {
      if (!file.endsWith(".go")) continue;

      const folder = dirname(file);
      const root = folder.split("/internal/")[0].split("/cmd/")[0];
      const mod = read(`${root}/go.mod`).match(/^module\s+([^\s]+)/m)?.[1];

      assert(mod && pkg === mod + folder.slice(root.length), `Go package mismatch: ${file} ${pkg}`);
      files.set(file, read(file));
    }
  }

  for (const [, file] of entries) if (file.endsWith(".go")) files.set(file, read(file));
  if (!files.size) return {};

  return JSON.parse(
    execFileSync("go", ["run", "tools/architecture/go-symbols.go"], {
      input: JSON.stringify(Object.fromEntries(files)),
      encoding: "utf8",
      timeout: 90000,
      env: {
        ...process.env,
        GOTOOLCHAIN: "local",
        GOPROXY: "off",
        GOWORK: "off",
        GOTELEMETRY: "off",
      },
    }),
  );
}

function resolver(read, entries) {
  const cache = new Map();
  const scripts = JSON.parse(read("package.json")).scripts;
  const go = goIndex(read, entries);

  function locate(path, name, test = false) {
    if (!test && name.startsWith("line:")) {
      const rows = read(path).split("\n");
      const selector = name.slice(5);
      const matches = rows.flatMap((row, index) => (row.trim() === selector ? [index + 1] : []));

      assert(selector && matches.length === 1, `Missing or ambiguous symbol: ${path} ${name}`);

      return `[${path.split("/").at(-1)}](../${path}#L${matches[0]})`;
    }

    if (path.endsWith(".go")) {
      if (!cache.has(path)) cache.set(path, { source: read(path) });

      const line = go[path]?.[name];

      assert(Number.isInteger(line), `Missing ${test ? "named test" : "symbol"}: ${path} ${name}`);
      if (test)
        assert(
          path.endsWith("_test.go") && /^Test[A-Z0-9_]/.test(name),
          `Invalid Go test: ${name}`,
        );

      return `[${name}](../${path}#L${line})`;
    }

    if (!cache.has(path)) cache.set(path, declarations(read(path), path));

    const node = cache.get(path).symbols.get(name);

    assert(node, `Missing ${test ? "named test" : "symbol"}: ${path} ${name}`);
    if (test) assert(hasAssertion(node), `No assertions: ${path} ${name}`);

    const label =
      test && node.type !== "CallExpression" ? `${path.split("/").at(-1)} › ${name}` : name;

    return `[${label}](../${path}#L${node.loc.start.line})`;
  }

  return ([id, file, symbol, ...checks]) => {
    assert(checks.length, `Missing tests: ${id}`);
    const tests = checks.map(([path, name, command, pkg]) => {
      assert(
        /^pnpm [\w:-]+$/.test(command) && Object.hasOwn(scripts, command.slice(5)),
        `Missing command: ${command}`,
      );
      assert.equal(Boolean(pkg), path.endsWith(".go"), `Go package: ${path}`);

      return { command, key: checkKey(pkg ?? path, name), link: locate(path, name, true) };
    });

    assert.equal(
      new Set(tests.map((t) => `${t.command}:${t.key}`)).size,
      tests.length,
      `Duplicate test: ${id}`,
    );
    // У группы интеграционных проверок одна итоговая строка, иногда в вызывающем файле.
    const marker = new RegExp(`\\b${id}\\b`);

    assert(
      checks.some(([path]) => marker.test(cache.get(path).source)),
      `Missing test case: ${id}`,
    );

    return { code: locate(file, symbol), tests };
  };
}

export function journal(text, rules, version) {
  const latest = new Map();
  const seen = new Set();
  let run;

  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) {
      run = line.match(/^## R(\d{2,})\b/)?.[1];
      if (!run) continue;
      assert(!seen.has(run), `Duplicate run: R${run}`);
      assert(Number(run) > Number([...seen].at(-1) ?? 0), `Out of order: R${run}`);
      assert(text.includes(`<a id="r${run}"></a>`), `Missing anchor: r${run}`);
      seen.add(run);
    }

    if (!line.startsWith("TF-RUN")) continue;

    const fields = line.split("|").map((field) => field.trim());
    const [tag, revision, command, environment, status, list, evidence] = fields;

    assert(
      run && Number(run) > 15 && [6, 7].includes(fields.length) && tag === "TF-RUN",
      `Invalid record: ${line}`,
    );
    assert(/^sha256:[a-f0-9]{64}$/.test(revision), `Invalid version: R${run}`);
    assert(
      command && environment && /^(pass|fail|blocked)$/.test(status) && list,
      `Incomplete run: R${run}`,
    );
    if (revision !== version) continue;

    const required = new Set();

    for (const id of validateIds(list.split(/\s+/))) {
      const checks = rules.get(id)?.tests.filter((t) => t.command === command);

      assert(checks?.length, `Unknown check: ${id} ${command}`);

      for (const { key } of checks) {
        required.add(key);
        latest.set(`${id}:${command}:${key}`, { run, status, environment });
      }
    }

    if (status === "pass") {
      assert(evidence, `Missing named checks: R${run}`);
      const keys = JSON.parse(evidence);

      assert(Array.isArray(keys) && keys.length === required.size, `Invalid checks: R${run}`);
      assert.deepEqual(new Set(keys), required, `Invalid checks: R${run}`);
    } else {
      assert.equal(fields.length, 6, `Unexpected evidence: R${run}`);
    }
  }

  for (let i = 1; i <= 15; i++) assert(seen.has(String(i).padStart(2, "0")), `Missing run: R${i}`);

  return latest;
}

function testLinks(tests) {
  return tests.map(({ command, link }) => `${link} · \`${command}\``).join("<br>");
}

export function matrix(read, registry, version, regressions = []) {
  const ids = requirements(read(criteria));
  const resolve = resolver(read, [...registry, ...regressions]);
  const rules = new Map();

  for (const entry of registry) {
    const [id] = entry;

    assert(ids.has(id), `Unknown requirement: ${id}`);
    assert(!rules.has(id), `Duplicate binding: ${id}`);
    rules.set(id, resolve(entry));
  }

  const runs = journal(read("docs/PROGRESS.md"), rules, version);
  let confirmed = 0;
  const groups = new Map();

  for (const id of ids) {
    const rule = rules.get(id);

    assert(rule, `Missing binding: ${id}`);
    const results = rule.tests.map(({ command, key }) => runs.get(`${id}:${command}:${key}`));
    const mixed = new Set(results.filter(Boolean).map((result) => result.environment)).size > 1;
    const key = group(id);
    if (!groups.has(key)) groups.set(key, { rows: [], passed: 0 });

    const partition = groups.get(key);

    if (!mixed && results.every((result) => result?.status === "pass")) {
      confirmed++;
      partition.passed++;
    }

    const proof = results.map((result) =>
      result
        ? `[${result.status} · R${result.run}](PROGRESS.md#r${result.run}) · ${result.environment}`
        : "Не подтверждено",
    );
    if (mixed) proof.push("Не подтверждено: разные среды");

    const anchor = id.toLowerCase();

    partition.rows.push(
      `| <a id="${anchor}"></a>[${id}](../${criteria}#${anchor}) | ${rule.code} | ${testLinks(rule.tests)} | ${proof.join("<br>")} |`,
    );
  }

  const sections = [...groups].map(
    ([name, { passed, rows }]) => `## ${name} · ${passed} из ${rows.length}

| Правило | Реализация | Именованный тест и команда профиля | Результат и среда |
| --- | --- | --- | --- |
${rows.join("\n")}`,
  );
  const review = regressions.map((entry) => {
    const [id] = entry;
    const { code, tests } = resolve(entry);
    const anchor = id.toLowerCase();

    return `| <a id="${anchor}"></a>[${id}](../specs/refactor.md#${anchor}) | ${code} | ${testLinks(tests)} |`;
  });

  return `# Матрица приёмки

[Сценарии](../specs/README.md) · [Критерии](../${criteria}) · [Как подтвердить прогон](../specs/evidence.md) · [История](PROGRESS.md)

Версия исходного дерева: \`${version}\`.

Подтверждено по журналу: **${confirmed} из ${ids.size}**. Для каждого ID нужны успешные прогоны всех перечисленных проверок этой версии в одной среде. Тесты и результаты перечислены в одном порядке.

${sections.join("\n\n")}

## Регрессии интерфейса

Здесь указаны точки проверки. Результаты запусков — в [журнале](PROGRESS.md).

| Задача | Реализация | Именованный тест и команда |
| --- | --- | --- |
${review.join("\n")}
`;
}

export function checkAnchor(text, anchor, href) {
  const line = anchor.match(/^L([1-9]\d*)(?:-L([1-9]\d*))?$/);

  if (line) {
    const end = Number(line[2] ?? line[1]);

    assert(
      end >= Number(line[1]) && end <= text.trimEnd().split("\n").length,
      `Invalid line: ${href}`,
    );

    return;
  }

  assert.equal(
    text.split(`<a id="${anchor}"></a>`).length,
    2,
    `Missing or duplicate anchor: ${href}`,
  );
}
