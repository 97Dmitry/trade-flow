import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { aliases, inspect, matches, publicEntries, resolveImport } from "./resolve-imports.mjs";
import { boundary, codeRule, packageRule, serverDependency } from "./rules.mjs";
import { barrelPaths, browserPaths, cycles } from "./graph.mjs";
import { projects, validateProjects, checkRoots } from "./projects.mjs";
import { inspectGo } from "./go.mjs";

export const required = projects.filter((p) => p.language === "ts").map((p) => p.root);

function* sources(root, dir) {
  if (!existsSync(join(root, dir))) return;

  for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
    const file = join(dir, item.name);
    if (item.isDirectory()) {
      if (
        !/^(node_modules|dist|dist-dev|\.next|test|tests|coverage|fixtures|__tests__)$/.test(
          item.name,
        )
      )
        yield* sources(root, file);
    } else if (/\.[cm]?[jt]sx?$/.test(file) && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file))
      yield file;
  }
}

function workspaceTarget(name, version) {
  return /^workspace:(@tradeflow\/[^@]+)@/.exec(version)?.[1] ?? name;
}

function entityBarrel(file, body) {
  return (
    /\/infrastructure\/persistence\/(?:entities\/)?index\.ts$/.test(file) &&
    body.length > 0 &&
    body.every(
      (node) =>
        node.type === "ExportNamedDeclaration" &&
        node.specifiers.length > 0 &&
        node.specifiers.every((item) => item.type === "ExportSpecifier") &&
        /^\.\/[^/]+\.orm-entity(?:\.[jt]s)?$/.test(node.source?.value),
    )
  );
}

function privateStorage({ file, path, metadata }, persistence) {
  if (metadata || /\.(orm-)?entity\.ts$/.test(file)) return !persistence;

  return (
    file.includes("/infrastructure/persistence/") ||
    /(?:\.repository|\/persistence|\/nest)\.ts$|\/repositories\//.test(file) ||
    (file.includes("/entities/") && !path.startsWith("domain/entities/"))
  );
}

export function check(root = process.cwd(), registry = projects) {
  validateProjects(registry);
  const legacy =
    !["libs/backend", "apps/cli", "apps/worker"].some((dir) => existsSync(join(root, dir))) &&
    existsSync(join(root, "apps/api/src/auction/domain/bidding.ts"));
  const errors = new Set();
  const fail = (file, name, reason) => errors.add(`${file} → ${name}: ${reason}`);
  const files = new Map();
  const entries = new Map();
  const configs = new Map();
  const edges = new Map();
  const runtime = new Map();
  const packages = [];

  function json(path) {
    try {
      return JSON.parse(readFileSync(join(root, path), "utf8"));
    } catch (error) {
      fail(path, "обход", `проверьте конфигурацию: ${error.message}`);

      return {};
    }
  }

  configs.set("tsconfig.base.json", json("tsconfig.base.json"));
  configs.set("tsconfig.server.json", json("tsconfig.server.json"));
  const selected = legacy
    ? registry.filter(({ id }) => ["api", "web", "contracts"].includes(id))
    : registry;

  checkRoots(root, selected, fail);

  for (const project of selected) {
    const { root: dir, id } = project;

    if (project.language === "go") {
      edges.set(id, inspectGo(root, project, json, fail));
      continue;
    }

    const pkg = { id, dir, json: json(`${dir}/package.json`) };

    packages.push(pkg);
    if (pkg.json.name !== `@tradeflow/${id}`) fail(dir, "name", `укажите @tradeflow/${id}`);

    const config = `${dir}/tsconfig.json`;

    configs.set(config, json(config));

    try {
      pkg.paths = aliases(configs, config);
    } catch (error) {
      fail(config, "paths", `исправьте extends: ${error.message}`);
      pkg.paths = [];
    }

    const roots =
      id === "web" ? (legacy ? ["app"] : ["app", "src"]) : id === "contracts" ? [""] : ["src"];

    for (const base of roots) {
      const start = join(dir, base);
      let count = 0;

      for (const file of sources(root, start)) {
        if (!file.endsWith(".d.ts")) count++;

        const path = file.slice(start.length + 1);
        if (id === "web" && base === "src" && /^(app|pages)\//.test(path))
          fail(file, "App Router", "перенесите маршруты в apps/web/app, экраны в src/views");

        const key = legacy && id === "api" ? `api/${path.split("/")[0]}` : id;

        files.set(file, {
          ...pkg,
          file,
          key,
          links: [],
          exports: [],
          path: base === "app" ? `app/${path}` : path,
        });
        edges.set(key, []);
      }

      if (!count) fail(start, "обход", "нет исходников: проверьте обязательный каталог");
    }
  }

  if (!legacy)
    for (const pkg of packages.filter((p) => p.dir.startsWith("libs/"))) {
      for (const [name, file] of publicEntries(files, pkg, fail)) entries.set(name, file);
    }

  for (const [file, from] of files) {
    let result;

    try {
      result = inspect(file, readFileSync(join(root, file), "utf8"), (node, ancestors) => {
        if (node.type === "Program") from.metadata = entityBarrel(file, node.body);

        const reason = codeRule(from, node, legacy, ancestors);
        if (reason) fail(file, `строка ${node.loc.start.line}`, reason);
      });
    } catch (error) {
      fail(file, "AST", `исправьте синтаксис: ${error.message}`);
      continue;
    }

    from.client = from.id === "web" && (result.client || /\/client\.[jt]sx?$/.test(file));
    if (!["web", "contracts"].includes(from.id)) from.server = from.json.name;
    if (/\/server\.[jt]sx?$/.test(file)) from.server = "server.ts";

    runtime.set(file, []);

    for (const { name, line, reexport, typeOnly } of result.imports) {
      const target = resolveImport(files, entries, from.paths, file, name);
      const to = files.get(target);
      const reason = boundary(from, to, name, entries, legacy);
      if (reason) fail(`${file}:${line}`, name, reason);
      if (serverDependency(name)) from.server = name;

      if (!to) {
        const workspace = name.match(/^(@tradeflow\/[^/]+)/);
        const alias = from.paths.some(({ pattern }) => pattern !== "*" && matches(pattern, name));
        if (
          workspace ||
          ((alias || /^(?:[./#]|@\/|apps\/|libs\/|tests?\/|fixtures\/|k6\/)/.test(name)) &&
            !/\.(?:css|svg|png|woff2?)$/.test(name))
        )
          fail(
            `${file}:${line}`,
            name,
            `путь вне графа: используйте ${workspace?.[1] ?? "публичный вход рабочего пакета"}`,
          );
        continue;
      }

      if (!reason && !typeOnly && from.id !== to.id && entries.get(name) === target) {
        const dependency = to.json.name;
        const version = from.json.dependencies?.[dependency];
        if (!version || workspaceTarget(dependency, version) !== dependency)
          fail(
            `${file}:${line}`,
            name,
            `добавьте ${dependency} в dependencies файла ${from.dir}/package.json`,
          );
      }

      from.links.push(target);
      if (reexport) from.exports.push(target);
      if (from.key !== to.key) edges.get(from.key).push({ to: to.key, file, name });
      else if (!typeOnly) runtime.get(file).push({ to: target, file, name });
    }
  }

  for (const [name, entry] of entries) {
    if (name.split("/").length !== 2 && !/\/(nest|persistence)$/.test(name)) continue;

    const persistence = name.endsWith("/persistence");
    const published = new Set([entry]);

    for (const file of published) {
      for (const target of files.get(file).exports) {
        if (privateStorage(files.get(target), persistence))
          fail(
            entry,
            target,
            persistence
              ? "приватное хранилище: оставьте только регистрацию БД и метаданные"
              : "приватное хранилище: экспортируйте операции; метаданные вынесите в ./persistence",
          );
        else published.add(target);
      }
    }
  }

  if (!legacy) {
    const byName = new Map();

    for (const pkg of packages) {
      const name = pkg.json.name;
      if (byName.has(name)) fail(pkg.dir, name, "повтор имени пакета");
      else if (name) byName.set(name, pkg.id);
    }

    for (const { id, dir, json } of packages) {
      const file = `${dir}/package.json`;
      const links = edges.get(id) ?? [];

      edges.set(id, links);

      for (const section of [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
      ]) {
        for (const [name, version] of Object.entries(json[section] ?? {})) {
          const target = workspaceTarget(name, version);
          if (!target.startsWith("@tradeflow/")) continue;

          const to = byName.get(target);

          if (!to) {
            fail(file, target, "нет пакета: проверьте имя workspace-зависимости");
            continue;
          }

          const reason = packageRule(id, to);
          if (reason && !links.some((link) => link.name === `${target}/persistence`))
            fail(file, target, reason);
          links.push({ to, file, name: target });
        }
      }
    }
  }

  cycles(edges, fail);
  cycles(runtime, fail);
  barrelPaths(files, fail);
  browserPaths(files, fail);

  return { errors: [...errors], count: files.size, legacy, edges };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { errors, count, legacy } = check();

  console.log(`Архитектура: ${count} файлов${legacy ? " (переходный граф)" : ""}`);

  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  }
}
