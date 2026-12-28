import { requireDemoDatabase } from "./require-demo-database";

export function devtoolsConfig(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const origin = process.env.ALLOWED_ORIGINS ?? "";
  const port = process.env.DEVTOOLS_PORT ?? "3003";

  if (
    process.env.DEVTOOLS_ENABLED !== "true" ||
    process.env.TRADEFLOW_MODE !== "demo" ||
    !["development", "test"].includes(process.env.NODE_ENV ?? "") ||
    url.username !== "tradeflow_app" ||
    !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
    new URL(origin).origin !== origin ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535
  )
    throw new Error("Local DevTools configuration required");

  const dev =
    process.env.NODE_ENV === "development" &&
    url.protocol === "postgresql:" &&
    url.hostname === "127.0.0.1" &&
    url.port &&
    url.pathname === "/tradeflow_dev" &&
    !url.search &&
    !url.hash;
  if (!dev) requireDemoDatabase(databaseUrl);

  return {
    origin,
    port: Number(port),
    host: url.hostname === "postgres" ? "0.0.0.0" : "127.0.0.1",
  };
}
