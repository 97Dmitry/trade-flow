import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const str = { type: "string" },
  int = { type: "integer" },
  bool = { type: "boolean" };
const uuid = { ...str, format: "uuid" },
  date = { ...str, format: "date-time" };
const money = { ...str, pattern: "^(0|[1-9][0-9]*)$", examples: ["10500000"] };
const enumeration = (...values) => ({ ...str, enum: values });
const nullable = (s) => ({ anyOf: [s, { type: "null" }] });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const obj = (properties, required = Object.keys(properties)) => ({
  type: "object",
  additionalProperties: false,
  properties,
  ...(required.length && { required }),
});
const page = (s) => obj({ items: { type: "array", items: s }, nextCursor: nullable(str) });
const role = enumeration("MANAGER", "TRADER", "VIEWER");
const roles = enumeration("OWNER", ...role.enum);
const phase = enumeration("DRAFT", "SCHEDULED", "LIVE", "SETTLING", "CANCELLED", "SOLD", "UNSOLD");
const participation = enumeration("LEADING", "OUTBID", "WON", "LOST");
const kind = enumeration("HOLD", "RELEASE", "SETTLE", "DEMO_CREDIT");
const fields = {
  title: { ...str, minLength: 5, maxLength: 140 },
  description: { ...str, minLength: 20, maxLength: 5000 },
  categoryId: uuid,
  city: str,
  quantity: { ...int, minimum: 1, maximum: 1000000 },
  unit: str,
  startMinor: money,
  stepMinor: money,
  durationSeconds: { ...int, minimum: 120, maximum: 604800 },
};
const schedule = { startsAt: { anyOf: [date, enumeration("now")] } };
const draftFields = Object.fromEntries(
  Object.entries(fields).map(([k, v]) => [k, k === "title" ? v : nullable(v)]),
);
const lot = {
  id: uuid,
  ...draftFields,
  phase,
  status: enumeration("DRAFT", "PUBLISHED", "CANCELLED", "SOLD", "UNSOLD"),
  version: int,
  bidCount: int,
  amountMinor: nullable(money),
  nextMinAmountMinor: nullable(money),
  startsAt: nullable(date),
  publishedAt: nullable(date),
  endsAt: nullable(date),
  initialEndsAt: nullable(date),
  hardEndsAt: nullable(date),
  settledAt: nullable(date),
  serverTime: date,
  cancellationReason: nullable(str),
};
const listing = { ...lot, sellerName: str, category: nullable(str) };
const user = { id: uuid, email: str, displayName: str },
  credentials = { email: { ...str, format: "email" }, password: { ...str, writeOnly: true } };
const timeRange = { from: date, to: date },
  sum = obj({ count: int, sumMinor: money });
const schemas = {
  Error: obj({ code: str, message: str, requestId: str, details: { type: "object" } }, [
    "code",
    "message",
    "requestId",
  ]),
  Session: obj({ ...user, csrfToken: str }),
  Organization: obj({ id: uuid, name: str, role: roles, status: str }),
  Invitation: obj({ id: uuid, email: str, role, expiresAt: date }),
  Category: obj({ id: uuid, code: str, label: str }),
  Auction: obj(lot),
  Listing: obj(listing),
  Bid: obj({
    id: uuid,
    alias: str,
    ordinal: int,
    amountMinor: money,
    acceptedAt: date,
    isMine: bool,
  }),
  Card: obj({
    ...listing,
    isSeller: bool,
    isLeading: bool,
    participation: nullable(participation),
    canBid: bool,
    canCancel: bool,
    canEdit: bool,
    bids: page(ref("Bid")),
  }),
  Receipt: obj({
    auctionId: uuid,
    bidId: uuid,
    amountMinor: money,
    ordinal: int,
    version: int,
    acceptedAt: date,
    endsAt: date,
    nextMinAmountMinor: nullable(money),
  }),
  Wallet: obj({
    availableMinor: money,
    heldMinor: money,
    totalMinor: money,
    version: str,
    currency: enumeration("RUB"),
  }),
  Entry: obj({
    id: uuid,
    transactionId: uuid,
    auctionId: nullable(uuid),
    kind,
    account: enumeration("AVAILABLE", "HELD"),
    signedAmountMinor: { ...str, pattern: "^-?[0-9]+$" },
    createdAt: date,
  }),
  Hold: obj({ id: uuid, auctionId: uuid, amountMinor: money, createdAt: date }),
  WorkspaceLot: obj({
    id: uuid,
    title: str,
    phase,
    amountMinor: nullable(money),
    endsAt: nullable(date),
    participation: nullable(participation),
  }),
  Deal: obj({
    auctionId: uuid,
    counterparty: str,
    amountMinor: money,
    settledAt: date,
    transactionId: nullable(uuid),
  }),
  Notification: obj({
    id: uuid,
    kind: str,
    resourceId: nullable(uuid),
    createdAt: date,
    readAt: nullable(date),
  }),
  Audit: obj({
    id: uuid,
    actorId: nullable(uuid),
    action: str,
    entityType: str,
    entityId: uuid,
    createdAt: date,
    changes: { type: "object" },
  }),
  Report: obj({
    orgId: uuid,
    period: obj({ from: nullable(date), to: nullable(date) }),
    sales: sum,
    purchases: sum,
    winRatePercent: nullable({ type: "number" }),
    activeHoldsMinor: money,
  }),
};
const paths = {};
const paging = { cursor: str, limit: { ...int, minimum: 1, maximum: 100, default: 25 } };
const content = (schema, type = "application/json") => ({ content: { [type]: { schema } } });

function route(
  method,
  path,
  operationId,
  response,
  { body, status = 200, query = {}, requiredQuery = [], scope = "org", key, csv = false } = {},
) {
  const parameters = [];
  const param = (name, schema, where = "header", required = true) =>
    parameters.push({ name, in: where, required, schema });
  for (const [, name] of path.matchAll(/\{(\w+)\}/g)) param(name, uuid, "path");
  if (scope === "org") param("X-Organization-Id", uuid);

  if (method !== "get") {
    param("Origin", str);
    if (scope !== "public") param("X-CSRF-Token", str);
    if (key) param("Idempotency-Key", uuid, "header", key === "required");
  }

  for (const [name, schema] of Object.entries(query))
    param(name, schema, "query", requiredQuery.includes(name));
  (paths[path] ??= {})[method] = {
    operationId,
    parameters,
    security: scope === "public" ? [] : [{ session: [] }],
    ...(body && { requestBody: { required: true, ...content(body) } }),
    responses: {
      [status]: {
        description: "Успех",
        ...content(response, csv ? "text/csv" : undefined),
        ...(key && { headers: { "Idempotency-Replayed": { schema: bool } } }),
      },
      default: { $ref: "#/components/responses/Error" },
    },
  };
}

const ok = obj({ ok: bool }),
  auth = { scope: "session" },
  anonymous = { scope: "public" };
const create = { status: 201, key: "optional" },
  command = { key: "required", body: obj({ expectedVersion: int }) };

route("get", "/health/live", "live", obj({ status: str, time: date }), anonymous);
route(
  "get",
  "/health/ready",
  "ready",
  obj({ status: str, time: date, database: str, redis: str }),
  anonymous,
);
route("post", "/auth/register", "register", obj({ ...user, status: str }), {
  ...anonymous,
  status: 201,
  body: obj({ ...credentials, displayName: str }),
});
route("post", "/auth/login", "login", ref("Session"), { ...anonymous, body: obj(credentials) });
route("post", "/auth/logout", "logout", ok, auth);
route("get", "/me", "me", ref("Session"), auth);
route("post", "/organizations", "createOrganization", obj({ id: uuid, name: str, status: str }), {
  ...auth,
  ...create,
  body: obj({ name: str }),
});
route("get", "/organizations/mine", "organizations", page(ref("Organization")), {
  ...auth,
  query: paging,
});
route(
  "get",
  "/members",
  "members",
  page(
    obj({
      id: uuid,
      orgId: uuid,
      orgName: str,
      userId: uuid,
      userEmail: str,
      userDisplayName: str,
      role: roles,
      status: str,
    }),
  ),
  { query: paging },
);
route(
  "patch",
  "/members/{userId}",
  "role",
  obj({ id: uuid, userId: uuid, role: roles, status: str }),
  { body: obj({ role }) },
);
route("delete", "/members/{userId}", "revoke", ok);
route("post", "/invitations", "invite", obj({ invitationId: uuid, token: str, message: str }), {
  ...create,
  body: obj({ email: str, role }),
});
route("get", "/invitations", "pendingInvitations", page(ref("Invitation")), { query: paging });
route("post", "/invitations/accept", "accept", obj({ orgId: uuid, orgName: str, role }), {
  ...auth,
  body: obj({ token: str }),
});
route("delete", "/invitations/{id}", "cancelInvitation", ok);
route("get", "/categories", "categories", page(ref("Category")));
const catalogFilters = {
  q: { ...str, maxLength: 160 },
  category: { ...str, maxLength: 64 },
  city: { ...str, maxLength: 80 },
  phase: enumeration("SCHEDULED", "LIVE", "SETTLING"),
  minPriceMinor: { ...money, maxLength: 15 },
  maxPriceMinor: { ...money, maxLength: 15 },
  sort: enumeration("price_asc", "price_desc", "newest", "ending_soon", "relevance"),
};
const pageSize = { ...int, minimum: 1, maximum: 100 };

schemas.Catalog = obj(
  {
    ...page(ref("Listing")).properties,
    source: enumeration("postgres", "opensearch"),
    degradation: nullable(enumeration("SEARCH_UNAVAILABLE", "SEARCH_STALE")),
  },
  ["items", "nextCursor"],
);
route("get", "/auctions", "catalog", ref("Catalog"), {
  query: {
    ...paging,
    limit: { ...pageSize, default: 25 },
    cursor: { ...str, maxLength: 4096 },
    visibleIds: {
      ...str,
      maxLength: 924,
      pattern:
        "^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:,[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}){0,24}$",
      description:
        "Повторная проверка не более 25 разных карточек в исходном порядке. Без cursor и без нового снимка.",
    },
    ...catalogFilters,
  },
});
paths["/auctions"].get.responses[409] = {
  description:
    "SEARCH_CURSOR_EXPIRED или SEARCH_RESTART_REQUIRED: запросить первую страницу с прежними фильтрами.",
  ...content(ref("Error")),
};
route("post", "/auctions", "draft", ref("Auction"), {
  ...command,
  status: 201,
  body: obj({ ...fields, ...schedule }, ["title"]),
});
route("patch", "/auctions/{id}", "edit", ref("Auction"), {
  key: "optional",
  body: obj({ ...draftFields, ...schedule, expectedVersion: int }, ["expectedVersion"]),
});
route("post", "/auctions/{id}/publish", "publish", ref("Auction"), command);
route("post", "/auctions/{id}/cancel", "cancel", ref("Auction"), {
  ...command,
  body: obj({ expectedVersion: int, reason: str }),
});
route("get", "/auctions/{id}", "auction", ref("Card"));
route("get", "/auctions/{id}/bids", "history", page(ref("Bid")), { query: paging });
route("post", "/auctions/{id}/bids", "bid", ref("Receipt"), {
  ...command,
  status: 201,
  body: obj({ amountMinor: money }),
});
route("get", "/me/auctions", "selling", page(ref("WorkspaceLot")), { query: { ...paging, phase } });
route("get", "/me/participations", "buying", page(ref("WorkspaceLot")), {
  query: { ...paging, phase, participation },
});
route("get", "/deals/{auctionId}", "deal", ref("Deal"));
route("get", "/wallet", "wallet", ref("Wallet"));
route("get", "/wallet/holds", "holds", page(ref("Hold")), { query: paging });
const statement = { ...timeRange, kind, auctionId: uuid };

route("get", "/wallet/entries", "entries", page(ref("Entry")), {
  query: { ...paging, ...statement },
});
route("get", "/wallet/entries.csv", "exportEntries", str, { query: statement, csv: true });
route("get", "/notifications", "notifications", page(ref("Notification")), {
  query: { ...paging, unread: bool },
});
route("patch", "/notifications/{id}/read", "read", obj({ status: str }));
route("get", "/audit", "audit", page(ref("Audit")), {
  query: { ...timeRange, ...paging, action: str },
});
route("get", "/reports/summary", "summary", ref("Report"), { query: timeRange });
route("get", "/reports/summary.csv", "exportReport", str, { query: timeRange, csv: true });
const count = { ...int, minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const total = obj({ count, sumMinor: money });
const ratio = nullable({ type: "number", minimum: 0, maximum: 100 });
const list = (items, maxItems = 10000) => ({ type: "array", items, maxItems });
const meta = obj({
  generation: { ...str, pattern: "^g[0-9]{1,16}$" },
  computedAt: date,
  measuredAt: nullable(date),
  lastVerifiedAt: nullable(date),
  freshness: enumeration("caught_up", "lagging", "incomplete", "unknown"),
  gaps: list(
    enumeration(
      "RANGE_LOST",
      "QUARANTINE",
      "MISSING_DEADLINE",
      "TELEMETRY_UNAVAILABLE",
      "PROJECTION_MISMATCH",
      "INCOMPLETE_HISTORY",
    ),
    12,
  ),
});
const analytics = (data) => obj({ data, meta });
const analyticSchemas = {
  AnalyticsSummary: analytics(
    obj(
      {
        sales: total,
        purchases: total,
        wonLots: count,
        participatedSoldLots: count,
        winRatePercent: ratio,
        winRateStatus: enumeration("confirmed", "none", "incomplete"),
      },
      ["sales", "purchases", "wonLots", "participatedSoldLots", "winRatePercent"],
    ),
  ),
  Turnover: analytics(
    obj({
      items: list(
        obj({
          date: { ...str, format: "date" },
          category: { ...str, maxLength: 128 },
          count,
          sumMinor: money,
        }),
      ),
    }),
  ),
  Activity: analytics(
    obj({
      buyer: obj({
        lots: count,
        hours: list(
          obj({
            day: { ...str, format: "date" },
            hour: { ...count, maximum: 23 },
            bids: count,
            lots: count,
          }),
        ),
      }),
      seller: obj({
        bids: count,
        lots: count,
        participants: count,
        extendedLots: count,
        known: count,
        missing: count,
        nearDeadline: count,
        nearDeadlinePercent: ratio,
        distribution: list(obj({ bids: count, lots: count })),
      }),
    }),
  ),
  PriceHistory: analytics(
    obj({
      items: list(obj({ ordinal: count, amountMinor: money, acceptedAt: date, endsAt: date }), 100),
      nextCursor: nullable({ ...str, pattern: "^[1-9][0-9]{0,15}$" }),
    }),
  ),
};

Object.assign(schemas, analyticSchemas);
const reportPeriod = { query: timeRange, requiredQuery: ["from", "to"] };

route("get", "/analytics/summary", "analyticsSummary", ref("AnalyticsSummary"), reportPeriod);
route("get", "/analytics/turnover", "turnover", ref("Turnover"), {
  query: {
    ...timeRange,
    side: enumeration("buy", "sell"),
    bucket: enumeration("day", "month"),
    groupBy: enumeration("none", "category"),
  },
  requiredQuery: ["from", "to", "side", "bucket"],
});
route("get", "/analytics/activity", "activity", ref("Activity"), reportPeriod);
route("get", "/analytics/auctions/{id}/price-history", "priceHistory", ref("PriceHistory"), {
  query: { ...paging, cursor: { ...str, pattern: "^[1-9][0-9]{0,15}$" } },
});
const api = {
  openapi: "3.1.0",
  info: { title: "TradeFlow", version: "1.0.0" },
  servers: [{ url: "/api/v1" }],
  paths,
  components: {
    schemas,
    securitySchemes: {
      session: {
        type: "apiKey",
        in: "cookie",
        name: "__Host-session_id",
        description: "Для локального HTTP-демо: tf_demo_session",
      },
    },
    responses: {
      Error: {
        description: "Ошибка запроса, бизнес-отказ или недоступность сервиса",
        ...content(ref("Error")),
      },
    },
  },
};

// Компилируем только формы, объявленные выше. Неизвестный тип останавливает сборку.
function type(s) {
  if (s.$ref) {
    const name = s.$ref.split("/").pop();

    assert.ok(Object.hasOwn(schemas, name));

    return `components["schemas"]["${name}"]`;
  }

  if (s.anyOf) return s.anyOf.map(type).join(" | ");
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (s.type === "array") return `Array<${type(s.items)}>`;
  if (s.type === "object")
    return s.properties
      ? `{ ${Object.entries(s.properties)
          .map(([k, v]) => `${JSON.stringify(k)}${s.required?.includes(k) ? "" : "?"}: ${type(v)}`)
          .join("; ")} }`
      : "Record<string, unknown>";
  if (s.type === "integer") return "number";
  assert.ok(["string", "number", "boolean", "null"].includes(s.type), JSON.stringify(s));

  return s.type;
}

function operation(op) {
  const args = [];

  for (const where of ["path", "query", "header"]) {
    const params = op.parameters.filter((p) => p.in === where);
    if (params.length)
      args.push(
        `${where}${params.some((p) => p.required) ? "" : "?"}: ${type(
          obj(
            Object.fromEntries(params.map((p) => [p.name, p.schema])),
            params.filter((p) => p.required).map((p) => p.name),
          ),
        )}`,
      );
  }

  const contentType = (r) =>
    `{ content: ${type(obj(Object.fromEntries(Object.entries(r.content).map(([k, v]) => [k, v.schema]))))} }`;
  const responses = Object.entries(op.responses).map(
    ([code, r]) => `${code}: ${contentType(r.$ref ? api.components.responses.Error : r)}`,
  );

  return `{ parameters: { ${args.join("; ")} }; ${op.requestBody ? `requestBody: ${contentType(op.requestBody)}; ` : ""}responses: { ${responses.join("; ")} } }`;
}

const declarations = [
  "// Сгенерировано командой pnpm api:generate. Изменяйте scripts/contract.mjs.",
  "export interface components { schemas: {",
  ...Object.entries(schemas).map(([name, s]) => `  ${name}: ${type(s)};`),
  "} }",
  "export interface paths {",
  ...Object.entries(paths).map(
    ([path, methods]) =>
      `  "${path}": {\n${Object.entries(methods)
        .map(([m, op]) => `    ${m}: ${operation(op)};`)
        .join("\n")}\n  };`,
  ),
  "}",
  "",
].join("\n");
const internal = {
  openapi: api.openapi,
  info: {
    title: "Analytics",
    version: "1.0.0",
    description:
      "JWT issuer tradeflow-api, audience analytics, subject user UUID, org, operation, generation; lifetime ≤30s. [from,to) ≤366 days. 120 requests/min per organization at the gateway.",
  },
  paths: Object.fromEntries(
    Object.entries(paths)
      .filter(([path]) => path.startsWith("/analytics/"))
      .map(([path, { get }]) => [
        path,
        {
          get: {
            ...get,
            parameters: get.parameters.filter((p) => p.in !== "header"),
            security: [{ service: [] }],
          },
        },
      ]),
  ),
  components: {
    schemas: { ...analyticSchemas, Error: obj({ code: str, message: str }) },
    responses: api.components.responses,
    securitySchemes: { service: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
  },
};
const continuation = { ...str, pattern: "^[A-Za-z0-9_-]+$", minLength: 1, maxLength: 2800 };
const searchSchemas = {
  SearchQuery: obj(
    { ...catalogFilters, limit: pageSize, cutAt: date, continuation, preview: { type: "boolean" } },
    ["limit", "sort", "cutAt"],
  ),
  SearchResult: obj({
    items: {
      type: "array",
      items: obj({ id: uuid, version: { ...str, pattern: "^[1-9][0-9]{0,18}$" } }),
      maxItems: 100,
    },
    next: nullable(continuation),
    measuredAt: date,
    freshness: enumeration("caught_up", "lagging"),
  }),
  SearchError: obj({
    code: enumeration(
      "SEARCH_CURSOR_EXPIRED",
      "SEARCH_RESTART_REQUIRED",
      "SEARCH_STALE",
      "SEARCH_UNAVAILABLE",
      "INVALID_SEARCH",
      "ACCESS_DENIED",
    ),
  }),
};
const searchApi = {
  openapi: api.openapi,
  info: {
    title: "Поиск лотов",
    version: "1.0.0",
    description:
      "JWT HS256, issuer tradeflow-api, audience search, subject и operation catalog, org UUID, SHA-256 тела, срок до 20 с. Срез живёт до 60 с. Не более 3 порций и 1800 мс на страницу. preview без продолжения предназначен для теневого сравнения.",
  },
  paths: {
    "/internal/v1/auctions/search": {
      post: {
        operationId: "searchCandidates",
        security: [{ service: [] }],
        requestBody: { required: true, ...content(ref("SearchQuery")) },
        responses: {
          200: { description: "Упорядоченные кандидаты", ...content(ref("SearchResult")) },
          409: {
            description: "Потерян снимок или требуется перезапуск",
            ...content(ref("SearchError")),
          },
          default: {
            description: "Отказ доступа, неверные параметры или недоступность",
            ...content(ref("SearchError")),
          },
        },
      },
    },
  },
  components: { securitySchemes: internal.components.securitySchemes, schemas: searchSchemas },
};
if (process.argv.includes("--write")) mkdirSync("libs/contracts/internal", { recursive: true });

for (const [name, source] of [
  ["openapi.json", JSON.stringify(api, null, 2) + "\n"],
  ["api.d.ts", declarations],
  ["internal/analytics.openapi.yaml", JSON.stringify(internal, null, 2) + "\n"],
  ["internal/search.openapi.yaml", JSON.stringify(searchApi, null, 2) + "\n"],
  [
    "src/search-schema.generated.ts",
    `// pnpm api:generate\nexport const schemas = ${JSON.stringify(searchSchemas, null, 2)};\n` +
      Object.entries(searchSchemas)
        .map(([name, schema]) => `export type ${name} = ${type(schema)};\n`)
        .join(""),
  ],
  [
    "../../apps/api/src/http/analytics/contract.generated.ts",
    `// pnpm api:generate\nexport const schemas = ${JSON.stringify(analyticSchemas, null, 2)};\n`,
  ],
]) {
  const path = `libs/contracts/${name}`;
  if (process.argv.includes("--write")) writeFileSync(path, source);
  assert.equal(source === readFileSync(path, "utf8"), true, `${path}: pnpm api:generate`);
}

console.log(`${Object.values(paths).flatMap(Object.keys).length} операций`);
