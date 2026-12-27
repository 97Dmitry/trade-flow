import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

export const schemaInput = "{workspaceRoot}/libs/contracts/events/**/*";

export function inspectGo(root, project, json, fail) {
  const { root: dir, nxName, id } = project;
  const file = `${dir}/project.json`;
  const config = json(file);
  if (config.name !== nxName || !config.implicitDependencies?.includes("@tradeflow/contracts"))
    fail(file, "contracts", "требуются имя Nx и явная зависимость от схем");

  for (const name of ["build", "test"]) {
    const target = config.targets?.[name];
    if (!target?.inputs?.includes(schemaInput) || !target.inputs.includes("{projectRoot}/**/*"))
      fail(file, name, "в inputs нужны исходники и схемы events");
    if (!new RegExp(`\\bgo ${name}\\b`).test(target?.command ?? target?.options?.command ?? ""))
      fail(file, name, `укажите go ${name}`);
    if (
      name === "build" &&
      !target?.outputs?.some((path) => path.startsWith("{workspaceRoot}/dist/"))
    )
      fail(file, name, "бинарники размещайте в dist/");
  }

  const cwd = resolve(root, dir);

  try {
    const raw = execFileSync("go", ["list", "-mod=readonly", "-json", "./..."], {
      cwd,
      encoding: "utf8",
      timeout: 60000,
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        GOTOOLCHAIN: "local",
        GOWORK: "off",
        GOPROXY: "off",
        GOTELEMETRY: "off",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    // В потоке go list каждая запись — объект с открывающей скобкой в нулевой колонке.
    const packages = raw
      .trim()
      .split(/\n(?=\{)/)
      .map((text) => JSON.parse(text));
    const mod = packages[0].Module?.Path;

    for (const pkg of packages) {
      if (
        !mod ||
        pkg.Module?.GoMod !== join(cwd, "go.mod") ||
        pkg.Module.Path !== mod ||
        !pkg.Module.Main
      )
        fail(dir, pkg.ImportPath, "пакет вне модуля go.mod");
      if (!/\/(domain|application)(\/|$)/.test(pkg.ImportPath)) continue;

      for (const dep of pkg.Deps ?? []) {
        if (
          /^(database\/sql|github.com\/(?:twmb|ClickHouse|elastic|opensearch-project)\/)/i.test(
            dep,
          ) ||
          dep.startsWith(`${mod}/internal/infrastructure`) ||
          dep.startsWith(`${mod}/internal/adapters`)
        )
          fail(pkg.ImportPath, dep, "прикладному расчёту нужен порт вместо клиента хранилища");
      }
    }
  } catch (error) {
    fail(dir, id, `go list: ${error.message}`);
  }

  return [{ file, name: "@tradeflow/contracts", to: "contracts" }];
}
