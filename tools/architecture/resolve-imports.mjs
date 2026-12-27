import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const { parse } = createRequire(import.meta.url)("@babel/parser");

function unwrap(node) {
  while (
    [
      "TSAsExpression",
      "TSSatisfiesExpression",
      "TSTypeAssertion",
      "TSNonNullExpression",
      "TSInstantiationExpression",
    ].includes(node?.type)
  )
    node = node.expression;

  return node;
}

function staticText(node, constants) {
  node = unwrap(node);
  if (node?.type === "StringLiteral") return node.value;

  if (node?.type === "Identifier") {
    const binding = constants.get(node.name);
    if (!binding) return;

    if (!binding.checked) {
      // Помечаем до вычисления: циклическая ссылка не даёт статической строки.
      binding.checked = true;
      binding.text = staticText(binding.init, binding.scope);
    }

    return binding.text;
  }

  if (node?.type === "BinaryExpression" && node.operator === "+") {
    const left = staticText(node.left, constants);
    const right = staticText(node.right, constants);
    if (left !== undefined && right !== undefined) return left + right;
  }

  if (node?.type === "TemplateLiteral") {
    let value = node.quasis[0].value.cooked;

    for (const [i, expression] of node.expressions.entries()) {
      const part = staticText(expression, constants);
      if (part === undefined) return;
      value += part + node.quasis[i + 1].value.cooked;
    }

    return value;
  }
}

function shadow(scope, pattern) {
  if (!pattern) return;

  switch (pattern.type) {
    case "Identifier":
      scope.delete(pattern.name);
      break;
    case "AssignmentPattern":
      shadow(scope, pattern.left);
      break;
    case "RestElement":
      shadow(scope, pattern.argument);
      break;
    case "ObjectPattern":
      for (const item of pattern.properties) shadow(scope, item.value ?? item.argument);
      break;
    case "ArrayPattern":
      for (const item of pattern.elements) shadow(scope, item);
      break;
    case "TSParameterProperty":
      shadow(scope, pattern.parameter);
  }
}

// Сначала собираем все имена блока. Замыкание может выполниться после объявления const.
function scopeFor(node, outer) {
  let statements = [];
  if (["Program", "BlockStatement", "StaticBlock", "TSModuleBlock"].includes(node.type))
    statements = node.body;
  else if (node.type === "SwitchStatement")
    statements = node.cases.flatMap((item) => item.consequent);
  else if (node.type === "ForStatement") statements = [node.init];
  else if (["ForOfStatement", "ForInStatement"].includes(node.type)) statements = [node.left];
  else if (!node.params && node.type !== "CatchClause") return outer;

  const scope = new Map(outer);

  shadow(scope, node.id);
  shadow(scope, node.param);
  for (const param of node.params ?? []) shadow(scope, param);

  for (const statement of statements) {
    const declaration = statement?.declaration ?? statement;
    if (declaration?.type === "VariableDeclaration") {
      for (const { id, init } of declaration.declarations) {
        if (declaration.kind === "const" && id.type === "Identifier")
          scope.set(id.name, { init, scope });
        else shadow(scope, id);
      }
    } else if (["FunctionDeclaration", "ClassDeclaration"].includes(declaration?.type))
      shadow(scope, declaration.id);
  }

  return scope;
}

function typeOnly(node, parent) {
  return (
    node.type === "TSImportType" ||
    node.importKind === "type" ||
    node.exportKind === "type" ||
    (node.type === "TSExternalModuleReference" && parent?.importKind === "type") ||
    (node.specifiers?.length > 0 &&
      node.specifiers.every((s) => s.importKind === "type" || s.exportKind === "type"))
  );
}

export function inspect(file, text, checkNode) {
  const { program } = parse(text, {
    sourceType: "unambiguous",
    createImportExpressions: true,
    plugins: [
      "decorators-legacy",
      ["typescript", { dts: file.endsWith(".d.ts") }],
      ...(file.endsWith("x") ? ["jsx"] : []),
    ],
  });
  const imports = [];
  const exposed = new Set();
  const exposedLoads = new Set();
  const bindings = new Map();

  function expose(value) {
    const node = unwrap(value);
    if (node?.type === "ImportExpression" || node?.type === "CallExpression")
      exposedLoads.add(node);
    if (node?.type === "AwaitExpression") expose(node.argument);
    if (node?.type === "Identifier") exposed.add(node.name);
    if (node?.type === "MemberExpression") expose(node.object);
    if (node?.type === "ArrayExpression") node.elements.forEach(expose);
    if (node?.type === "SpreadElement") expose(node.argument);
    if (node?.type === "ObjectExpression")
      for (const property of node.properties) expose(property.value ?? property.argument);
  }

  for (const statement of program.body) {
    if (statement.type === "ExportNamedDeclaration" && !statement.source)
      for (const specifier of statement.specifiers) exposed.add(specifier.local.name);
    if (statement.type === "ExportDefaultDeclaration") expose(statement.declaration);

    const declaration = statement.declaration ?? statement;

    if (declaration.type === "VariableDeclaration")
      for (const { id, init } of declaration.declarations) {
        if (id.type !== "Identifier") continue;
        bindings.set(id.name, init);
        if (statement.type === "ExportNamedDeclaration") exposed.add(id.name);
      }
  }

  // Set обходит и добавленные имена: export const Store = Alias; const Alias = Repo.
  for (const name of exposed) expose(bindings.get(name));
  const ancestors = [];

  function visit(node, outer) {
    if (!node?.type || typeof node.type !== "string") return;

    const constants = scopeFor(node, outer);
    let source;

    switch (node.type) {
      case "ImportDeclaration":
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
      case "ImportExpression":
        source = node.source;
        break;
      case "TSImportType":
        source = node.source;
        break;
      case "TSExternalModuleReference":
        source = node.expression;
        break;
      case "CallExpression":
        if (
          node.callee.name === "require" ||
          (node.callee.object?.name === "require" && node.callee.property?.name === "resolve")
        )
          source = node.arguments[0];
    }

    if (source) {
      const name = staticText(source, constants);
      if (name !== undefined)
        imports.push({
          name,
          line: node.loc.start.line,
          typeOnly: /\.d\.[cm]?ts$/.test(file) || typeOnly(node, ancestors.at(-1)),
          reexport:
            exposedLoads.has(node) ||
            node.type.startsWith("Export") ||
            node.specifiers?.some((specifier) => exposed.has(specifier.local.name)),
        });
    }

    checkNode(node, ancestors);
    ancestors.push(node);

    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => visit(child, constants));
      else if (value?.type) visit(value, constants);
    }

    ancestors.pop();
  }

  visit(program, new Map());

  return {
    imports,
    client:
      program.directives.some((d) => d.value.value === "use client") ||
      imports.some((item) => item.name === "client-only"),
  };
}

const extensions = [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs"];

export function findSource(files, path) {
  if (files.has(path)) return path;

  const base = path.replace(/\.[cm]?jsx?$/, "");

  for (const stem of [base, join(base, "index")]) {
    for (const ext of extensions) if (files.has(stem + ext)) return stem + ext;
  }
}

// Проверяем исходники до сборки: ./dist/src/foo.js или ./dist/foo.js → src/foo.ts.
export function publicEntries(files, pkg, fail) {
  const entries = new Map();
  const manifest = `${pkg.dir}/package.json`;
  const exports = pkg.json.exports ?? {};
  const allowed =
    pkg.id === "contracts"
      ? [".", "./client", "./api", "./realtime", "./events"]
      : [".", "./nest", "./persistence"];
  if (["auction", "identity", "organization", "ledger", "platform"].includes(pkg.id))
    allowed.push("./cli");
  if (!exports["."]) fail(manifest, ".", "exports: объявите основной вход с types и runtime");

  for (const [key, entry] of Object.entries(exports)) {
    const runtime = [entry?.default, entry?.require, entry?.import].filter(Boolean);
    const types = entry?.types;
    const stem = key === "." ? "index" : key.slice(2);
    const valid =
      allowed.includes(key) &&
      (key !== "./cli" ||
        (types === "./dist/cli.d.ts" && runtime.every((path) => path === "./dist/cli.js"))) &&
      Object.keys(entry ?? {}).every((key) =>
        ["types", "default", "require", "import"].includes(key),
      ) &&
      typeof types === "string" &&
      /^\.\/(?:[\w-]+\/)*[\w-]+\.d\.ts$/.test(types) &&
      runtime.length &&
      runtime.every(
        (path) =>
          typeof path === "string" &&
          /^\.\/dist\/(?:[\w-]+\/)*[\w-]+\.[cm]?js$/.test(path) &&
          path.replace(/\.[cm]?js$/, ".d.ts") === types,
      );
    const base = valid && runtime[0].slice("./dist/".length).replace(/\.[cm]?js$/, "");
    const source =
      valid &&
      (findSource(files, join(pkg.dir, base)) ?? findSource(files, join(pkg.dir, "src", base)));

    if (!source || (pkg.id !== "contracts" && source !== `${pkg.dir}/src/${stem}.ts`)) {
      fail(manifest, key, `exports: укажите types и runtime из dist для src/${stem}.ts`);
      continue;
    }

    entries.set(pkg.json.name + key.slice(1), source);
  }

  return entries;
}

export function aliases(configs, path, seen = new Set()) {
  if (seen.has(path)) throw Error(`цикл extends: ${path}`);
  seen.add(path);
  const config = configs.get(path);
  const options = config?.compilerOptions;

  if (!options?.paths && config?.extends) {
    const parent = join(dirname(path), config.extends.replace(/\.json$/, "") + ".json");
    if (!configs.has(parent)) throw Error(`нет ${parent}`);

    return aliases(configs, parent, seen);
  }

  return Object.entries(options?.paths ?? {})
    .map(([pattern, paths]) => ({
      pattern,
      paths: paths.map((p) => join(dirname(path), options.baseUrl ?? ".", p)),
    }))
    .sort((a, b) => b.pattern.split("*")[0].length - a.pattern.split("*")[0].length);
}

export function matches(pattern, name) {
  const [prefix, suffix] = pattern.split("*");

  return suffix === undefined ? pattern === name : name.startsWith(prefix) && name.endsWith(suffix);
}

export function resolveImport(files, entries, paths, file, name) {
  if (name.startsWith(".")) return findSource(files, join(dirname(file), name));

  for (const { pattern, paths: candidates } of paths) {
    const [prefix, suffix] = pattern.split("*");
    if (!matches(pattern, name)) continue;

    const match = name.slice(prefix.length, name.length - (suffix?.length ?? 0));

    for (const path of candidates) {
      const source = findSource(files, path.replace("*", match));
      if (source) return source;
    }

    break;
  }

  return entries.get(name) ?? findSource(files, name);
}
