import { isBuiltin } from "node:module";
import { oldBoundary } from "./legacy.mjs";

const allowed = {
  api: [
    "auction",
    "ledger",
    "organization",
    "identity",
    "notifications",
    "audit",
    "reporting",
    "platform",
    "contracts",
  ],
  cli: ["auction", "ledger", "organization", "identity", "notifications", "audit", "platform"],
  worker: ["auction", "ledger", "notifications", "audit", "platform"],
  auction: ["ledger", "organization", "notifications", "audit", "platform"],
  organization: ["ledger", "identity", "audit", "notifications", "platform"],
  identity: ["platform"],
  ledger: ["platform"],
  notifications: ["platform"],
  audit: ["platform"],
  reporting: ["platform"],
  platform: ["contracts"],
  contracts: [],
  web: ["contracts"],
  search: ["contracts", "platform"],
  "notifications-delivery": ["contracts", "platform"],
};
const database =
  /^(?:typeorm|pg|postgres|ioredis|redis|@nestjs|@prisma|kafkajs|@platformatic\/kafka|@confluentinc|@opensearch-project|@clickhouse|node-rdkafka)(?:\/|$)/;
const layers = ["app", "views", "widgets", "features", "entities", "shared"];
const transport = /(?:\.controller|\.gateway)\.ts$|\/controllers\//;
const pure = /\/(?:money|auction-clock|auction-version|wallet-version|merge-snapshot)\.ts$/;

export function serverDependency(name) {
  return (
    isBuiltin(name) ||
    database.test(name) ||
    /^(server-only|next\/(?:headers|server|cache))(\/|$)/.test(name)
  );
}

function fsd(from, to, name) {
  const [a, slice] = from.split("/");
  const [b, target, ...rest] = to.split("/");
  if (!layers.includes(b)) return "перенесите код в views, widgets, features, entities или shared";
  if (layers.indexOf(a) > layers.indexOf(b))
    return `импорт вверх ${a} → ${b}: перенесите композицию в ${b}`;
  if (a === "app" && b === "app") return;

  if (a === b && slice === target) {
    if (!name.startsWith(".") || /^index\.[tj]sx?$/.test(rest.join("/")))
      return "внутри слайса используйте прямой относительный импорт без собственного index.ts";

    return;
  }

  if (a === b && a !== "shared") return "соседние слайсы: свяжите их в вышестоящем слое";
  if (!/^(index|server|client)\.[tj]sx?$/.test(rest.join("/")))
    return `приватный файл: используйте @/${b}/${target}`;
}

export function packageRule(id, target) {
  if (!allowed[id]?.includes(target))
    return `${id} → ${target} запрещено: ${id === "web" ? "используйте @tradeflow/contracts" : "вынесите композицию в приложение"}`;
}

export function boundary(from, to, name, entries, legacy) {
  const { id, path } = from;
  const domain = path.includes("/domain/") || path.startsWith("domain/");
  const app = path.includes("/application/") || path.startsWith("application/");
  const same = to?.id === id;
  if (name.endsWith(".go") || /(?:^|\/)apps\/analytics\//.test(name))
    return "используйте HTTP или схему вместо исходников Go";
  if (
    id === "web" &&
    /(?:^|\/)(?:events|internal)(?:\/|$)/.test(name) &&
    name.includes("contracts")
  )
    return "закрытые контракты недоступны web";
  if (!legacy && to?.dir.startsWith("libs/backend/") && to.path === "cli.ts" && id !== "cli")
    return `вход только для apps/cli: используйте @tradeflow/${to.id}`;
  if (domain && (!same || !to.path.startsWith(path.split("domain/")[0] + "domain/")))
    return "автономный домен: используйте только собственный domain/";
  if (legacy && same && id === "api" && from.key !== to.key) return oldBoundary(path, to.path);
  if (
    transport.test(path) &&
    database.test(name) &&
    (!name.startsWith("@nestjs/") || name === "@nestjs/typeorm")
  )
    return "контроллер: вызовите публичный сценарий вместо драйвера БД";
  if (app && !legacy && (database.test(name) || /^(fastify|express|node:http|http$)/.test(name)))
    return "application: используйте собственный порт вместо ORM или HTTP";
  if (
    legacy &&
    app &&
    same &&
    /(^|\/)(infrastructure|entities|controllers|queries)\//.test(to.path)
  )
    return "application: используйте собственный порт";
  if (
    id === "contracts" &&
    (serverDependency(name) || /^(react|react-dom|next|client-only)(\/|$)/.test(name))
  )
    return "contracts: оставьте только переносимый транспорт";
  if (id === "web" && database.test(name)) return "web: используйте @tradeflow/contracts";
  if (id === "web" && pure.test(path) && (/^react\b/.test(name) || to?.path.endsWith(".tsx")))
    return "чистая функция: вынесите React в ui/";
  if (id === "worker" && /^(?:@nestjs\/platform-|fastify|express|cookie|passport)/.test(name))
    return "worker: оставьте HTTP-сессии в apps/api";
  if (!to) return;

  if (same) {
    if (id === "web" && !legacy) return fsd(path, to.path, name);
    if (app && !legacy && !/^(application|domain)\//.test(to.path))
      return "application: используйте domain/ или собственный порт";
    if (name.startsWith("@tradeflow/"))
      return "используйте прямой относительный импорт внутри пакета";

    return;
  }

  const registration = /\/(nest|persistence)$/.test(name);
  const wiring =
    (from.dir.startsWith("apps/") &&
      /^(main\.ts|bootstrap\/|realtime\/realtime\.module\.ts$|[^/]+\.module\.ts|data-source\.ts)/.test(
        path,
      )) ||
    (from.dir.startsWith("libs/backend/") &&
      path.startsWith("composition/") &&
      name.endsWith("/nest"));
  const metadata =
    wiring && id !== "web" && name.endsWith("/persistence") && to.dir.startsWith("libs/backend/");
  const reason = packageRule(id, to.id);
  if (!metadata && reason) return reason;
  if (
    legacy &&
    ((id === "web" && to.path === "client.ts") || (id === "api" && to.path === "api.d.ts"))
  )
    return;

  if (entries.get(name) !== to.file) {
    const suffix = id === "cli" && to.path === "cli.ts" ? "/cli" : "";

    return `приватный путь: используйте @tradeflow/${to.id}${suffix}`;
  }

  if (registration && !wiring)
    return `регистрация только в точке сборки приложения: используйте @tradeflow/${to.id}`;
}

const owners = {
  platform: [
    "outbox",
    "idempotency_keys",
    "integration_events",
    "event_sequences",
    "event_deliveries",
    "projection_runs",
    "projection_progress",
    "projection_checks",
    "projection_replacements",
    "search_withdrawals",
    "quarantine_cases",
    "quarantine_audit",
  ],
  ledger: [
    "wallets",
    "holds",
    "journal_entries",
    "journal_transactions",
    "ledger_accounts",
    "ledger_reconciliations",
  ],
  auction: ["auctions", "auction_participants", "bids", "deals"],
  organization: ["organizations", "memberships", "invitations"],
  identity: ["users", "sessions"],
  notifications: ["notifications"],
  audit: ["audit_log"],
};

function receiver(node) {
  return node?.property?.name ?? node?.property?.value ?? node?.name;
}

// Только локально видимые объявления. Не подменяем анализ типов угадыванием по имени метода.
function receiverType(object, ancestors) {
  if (object.type === "NewExpression") return object.callee.name;
  if (object.type === "CallExpression") return object.arguments[0]?.name;

  const name = receiver(object);
  if (!name) return;

  for (const parent of ancestors.toReversed()) {
    if (object.type === "Identifier" && ["Program", "BlockStatement"].includes(parent.type)) {
      for (const item of parent.body) {
        if (item.type !== "VariableDeclaration") continue;

        const binding = item.declarations.find(({ id }) => id.name === name);
        if (binding?.init?.type === "NewExpression") return binding.init.callee.name;
        if (binding) return binding.id.typeAnnotation?.typeAnnotation.typeName?.name;
      }
    }

    const params =
      parent.type === "ClassBody"
        ? parent.body.find((item) => item.kind === "constructor")?.params
        : parent.params;

    for (const param of params ?? []) {
      const arg = param.parameter ?? param;
      if (arg.name === name && arg.typeAnnotation)
        return arg.typeAnnotation.typeAnnotation.typeName?.name;
    }
  }
}

function unitCall(node, ancestors) {
  if (!["CallExpression", "OptionalCallExpression"].includes(node.type)) return false;

  const { callee } = node;
  if (!callee.object || !["run", "snapshot"].includes(receiver(callee))) return false;

  const type = receiverType(callee.object, ancestors);

  return type ? type === "UnitOfWork" : /^(unit|unitOfWork|uow)$/i.test(receiver(callee.object));
}

function databaseQuery(object, ancestors) {
  const type = receiverType(object, ancestors);
  if (type)
    return /^(EntityManager|DataSource|Pool|PoolClient|QueryRunner|DatabaseService)$/.test(type);

  return /^(db|database|manager|entityManager|dataSource|pool|queryRunner)$/i.test(
    receiver(object),
  );
}

// Проверяем явные обращения в AST; содержимое вычисляемого SQL требует отдельной проверки.
export function codeRule({ id, path }, node, legacy, ancestors = []) {
  const domain = /(^|\/)domain\//.test(path);
  const app = /(^|\/)application\//.test(path);
  const controller = transport.test(path);
  const member = node.type === "MemberExpression" || node.type === "OptionalMemberExpression";
  const method = member && (node.property.name ?? node.property.value);
  const identifier = node.type === "Identifier" && node.name;
  if (
    id === "contracts" &&
    node.type === "Program" &&
    node.body.some((statement) => {
      const declaration = statement.declaration ?? statement;

      return (
        declaration.type === "ExpressionStatement" ||
        declaration.declarations?.some(
          ({ init }) => init?.type === "CallExpression" || init?.type === "AwaitExpression",
        )
      );
    })
  )
    return "побочный эффект при импорте: перенесите вызов в функцию транспорта";
  if (
    domain &&
    ((member &&
      ["process", "performance", "Date"].includes(node.object.name) &&
      ["env", "now"].includes(method)) ||
      (node.type === "NewExpression" && node.callee.name === "Date" && !node.arguments.length) ||
      (node.type === "CallExpression" && node.callee.name === "Date") ||
      ["fetch", "WebSocket", "XMLHttpRequest", "AppDataSource"].includes(identifier))
  )
    return "домен: передайте данные и время извне";
  if (
    (["web", "contracts", "search", "notifications-delivery"].includes(id) &&
      !(id === "notifications-delivery" && path === "infrastructure/pg-inbox.ts") &&
      (["AppDataSource", "EntityManager", "QueryRunner", "DataSource"].includes(identifier) ||
        method === "getRepository" ||
        (method === "query" && databaseQuery(node.object, ancestors)))) ||
    (controller &&
      ["UnitOfWork", "EntityManager", "DataSource", "AppDataSource"].includes(identifier)) ||
    (app &&
      (identifier === "AppDataSource" ||
        (!legacy && ["EntityManager", "DataSource", "HttpStatus"].includes(identifier)))) ||
    ((app || controller) &&
      (method === "getRepository" || (method === "query" && databaseQuery(node.object, ancestors))))
  )
    return "прямой доступ к БД или HTTP: используйте прикладной порт";
  if (
    !legacy &&
    unitCall(node, ancestors) &&
    ancestors.some((parent, index) => unitCall(parent, ancestors.slice(0, index)))
  )
    return "вторая транзакция: используйте текущий UnitOfWork";
  if (
    ["transaction", "startTransaction"].includes(method) &&
    !(legacy
      ? /^(core\/migrations-runner|core\/services\/unit-of-work)\.ts$/.test(path)
      : (id === "platform" &&
          /(?:unit-of-work|transaction-scope|migrations-runner)\.ts$/.test(path)) ||
        id === "cli")
  )
    return "вторая транзакция: используйте текущий UnitOfWork";
  if (
    !legacy &&
    id === "api" &&
    [
      "AuctionClosingWorker",
      "CloseAuction",
      "closeNext",
      "closeDueAuctions",
      "closeAuction",
      "CloseAuctionHandler",
    ].includes(identifier)
  )
    return "закрытие запускается в apps/worker";
  if (
    id === "reporting" &&
    ["insert", "save", "update", "delete", "remove", "upsert"].includes(method)
  )
    return "reporting только для чтения: перенесите запись владельцу";

  const sql =
    node.type === "StringLiteral"
      ? node.value
      : node.type === "TemplateElement"
        ? node.value.raw
        : "";
  if (
    (app || controller) &&
    /\b(?:select\s+.+\s+from|insert\s+into|update\s+\w+\s+set|delete\s+from)\b/is.test(sql)
  )
    return "SQL: перенесите запрос в infrastructure/";

  if (id === "notifications-delivery" && sql) {
    for (const [, table] of sql.matchAll(
      /\b(?:insert\s+into|from|join|(?<!for )update|truncate(?:\s+table)?)\s+([\w".]+)/gi,
    )) {
      if (
        path !== "infrastructure/pg-inbox.ts" ||
        !["notification_delivery.inbox", "selected"].includes(table.toLowerCase())
      )
        return "доставка: разрешена только notification_delivery.inbox";
    }
  }

  if (legacy || !sql || (!Object.hasOwn(owners, id) && !["reporting", "platform"].includes(id)))
    return;

  for (const [, table] of sql.matchAll(
    /\b(?:insert\s+into|delete\s+from|update|truncate(?:\s+table)?)\s+(?:"?\w+"?\.)?"?(\w+)/gi,
  )) {
    const owner = Object.keys(owners).find((key) => owners[key].includes(table.toLowerCase()));
    if (id === "reporting") return "reporting только для чтения: перенесите запись владельцу";
    if (owner && owner !== id) return `чужая таблица ${table}: используйте @tradeflow/${owner}`;
  }
}
