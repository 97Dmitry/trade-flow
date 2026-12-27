import { prepareEvents } from "@tradeflow/contracts/events";

type Env = NodeJS.ProcessEnv;

function url(env: Env, key: string, protocols: string[]) {
  const value = env[key];
  if (!value || !URL.canParse(value)) throw new Error(`Invalid ${key}`);

  const parsed = new URL(value);
  if (!protocols.includes(parsed.protocol) || !parsed.hostname || parsed.hash)
    throw new Error(`Invalid ${key}`);

  return parsed;
}

function integer(env: Env, key: string, fallback: number, max: number) {
  const value = env[key] ?? String(fallback);
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error(`Invalid ${key}`);

  return Number(value);
}

// Проверяем до открытия соединений. Сообщения не содержат URL и их userinfo.
export function validateRuntime(kind: "api" | "worker", env: Env = process.env) {
  prepareEvents();
  const db = url(env, "DATABASE_URL", ["postgres:", "postgresql:"]);
  if (db.pathname.length < 2) throw new Error("Database name required");
  url(env, "REDIS_URL", ["redis:", "rediss:"]);
  if (env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)
    url(env, "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", ["http:", "https:"]);
  if (env.METRICS_TOKEN && !/^[\w.-]{12,256}$/.test(env.METRICS_TOKEN))
    throw new Error("Invalid METRICS_TOKEN");
  if (env.TYPEORM_LOGGING === "true") throw new Error("SQL logging is not allowed");
  if (!["redis", "kafka"].includes(env.NOTIFICATION_TRANSPORT ?? "redis"))
    throw new Error("Invalid NOTIFICATION_TRANSPORT");

  if (kind === "api") {
    const engine = env.CATALOG_ENGINE ?? "postgres";
    if (!["postgres", "shadow", "opensearch"].includes(engine))
      throw Error("Invalid CATALOG_ENGINE");
    if (
      (engine === "opensearch" || env.SEARCH_CURSOR_KEY !== undefined) &&
      ((env.SEARCH_CURSOR_KEY?.length ?? 0) < 32 ||
        env.SEARCH_CURSOR_KEY === env.SEARCH_API_KEY ||
        env.SEARCH_CURSOR_KEY === env.ANALYTICS_KEY)
    )
      throw Error("Invalid SEARCH_CURSOR_KEY");

    if (engine !== "postgres") {
      const target = url(env, "SEARCH_URL", ["https:", "http:"]);
      if (
        target.username ||
        target.password ||
        target.search ||
        target.pathname !== "/" ||
        (env.SEARCH_API_KEY?.length ?? 0) < 32 ||
        env.SEARCH_API_KEY === env.ANALYTICS_KEY
      )
        throw Error("Invalid search configuration");
    }

    const demo = env.TRADEFLOW_MODE === "demo";
    const origins = env.ALLOWED_ORIGINS?.split(",").map((o) => o.trim());
    if (
      !origins?.every((origin) => {
        if (!URL.canParse(origin)) return false;

        const { hostname, protocol, origin: normalized } = new URL(origin);

        return (
          origin === normalized &&
          (protocol === "https:" ||
            (demo && protocol === "http:" && ["127.0.0.1", "localhost"].includes(hostname)))
        );
      })
    )
      throw new Error("Invalid ALLOWED_ORIGINS");
    integer(env, "LOGIN_LIMIT", 10, 10000);
    integer(env, "BID_LIMIT", 30, 10000);
    integer(env, "ANALYTICS_LIMIT", 120, 10000);
    if (!["true", "false"].includes(env.ANALYTICS_ENABLED ?? "false"))
      throw Error("Invalid ANALYTICS_ENABLED");

    if (env.ANALYTICS_ENABLED === "true") {
      const target = url(env, "ANALYTICS_URL", ["https:", "http:"]);
      if (
        target.username ||
        target.password ||
        target.search ||
        target.pathname !== "/" ||
        !/^g[0-9]{1,16}$/.test(env.ANALYTICS_GENERATION ?? "") ||
        (env.ANALYTICS_KEY?.length ?? 0) < 32
      )
        throw Error("Invalid analytics configuration");
    }

    if (env.TRUST_PROXY_IP !== undefined && !["0", "1"].includes(env.TRUST_PROXY_IP))
      throw new Error("Invalid TRUST_PROXY_IP");
  }

  return { port: integer(env, "API_PORT", 3001, 65535) };
}
