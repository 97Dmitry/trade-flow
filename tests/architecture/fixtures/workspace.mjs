import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { check } from "../../../tools/architecture/check.mjs";
import { projects } from "../../../tools/architecture/projects.mjs";

const tsProjects = projects.filter((p) => p.language === "ts");

export function entry(name) {
  return { types: `./dist/${name}.d.ts`, default: `./dist/${name}.js` };
}

export function workspace(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), "tf-arch-"));

  t.after(() => rmSync(root, { recursive: true, force: true }));

  function write(path, content) {
    const file = join(root, path);
    if (content === null) return rmSync(file, { recursive: true, force: true });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  }

  write("tsconfig.server.json", { extends: "./tsconfig.base.json" });
  write("tsconfig.base.json", {
    compilerOptions: {
      paths: {
        "~/*": ["./libs/backend/*/src/index.ts"],
        "#ledger/*": ["libs/backend/ledger/src/*"],
        "#tests/*": ["tests/*"],
      },
    },
  });

  for (const { root: dir, id } of tsProjects) {
    write(`${dir}/package.json`, { name: `@tradeflow/${id}`, exports: { ".": entry("index") } });
    write(
      `${dir}/tsconfig.json`,
      id === "web"
        ? { compilerOptions: { paths: { "@/*": ["./src/*"] } } }
        : { extends: `${"../".repeat(dir.split("/").length)}tsconfig.base.json` },
    );
    write(`${dir}/src/index.ts`, "export {};");
  }

  write("apps/web/app/page.tsx", "export default () => null;");
  write("libs/backend/ledger/package.json", {
    name: "@tradeflow/ledger",
    exports: {
      ".": entry("index"),
      "./nest": entry("nest"),
      "./persistence": entry("persistence"),
    },
  });
  for (const file of ["nest", "persistence", "infrastructure/wallet.repository", "domain/money"])
    write(`libs/backend/ledger/src/${file}.ts`, "export {};");
  for (const [file, text] of Object.entries(extra)) write(file, text);

  return root;
}

export function passes(t, files) {
  assert.deepEqual(check(workspace(t, files), tsProjects).errors, []);
}

export function fails(t, files, source, dependency, reason) {
  const { errors } = check(workspace(t, files), tsProjects);

  assert.ok(
    errors.some(
      (error) => error.startsWith(source) && error.includes(dependency) && reason.test(error),
    ),
    `Ожидалось ${source} → ${dependency}: ${reason}\n${errors.join("\n")}`,
  );
}
