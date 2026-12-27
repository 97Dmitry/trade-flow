export function requireDemoDatabase(databaseUrl: string) {
  const url = new URL(databaseUrl);
  const localDemo =
    process.env.TRADEFLOW_MODE === "demo" &&
    url.hostname === "postgres" &&
    url.pathname === "/tradeflow" &&
    url.port === "5432";
  const test =
    process.env.NODE_ENV === "test" &&
    url.hostname === "127.0.0.1" &&
    /^\/tf_test_[a-f0-9]{16}$/.test(url.pathname);
  if (
    process.env.NODE_ENV === "production" ||
    url.protocol !== "postgresql:" ||
    url.search ||
    url.hash ||
    !(localDemo || test)
  )
    throw new Error("Isolated demo or test database required");
}
