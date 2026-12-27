import "reflect-metadata";
import { log, validateRuntime } from "@tradeflow/platform";
import { createApp } from "./bootstrap/configure-http";

export { createApp };

async function bootstrap() {
  const { port } = validateRuntime("api");
  const app = await createApp();

  await app.listen(port, process.env.NODE_ENV === "development" ? "127.0.0.1" : "0.0.0.0");
  log.info({ operation: "api.start", port, outcome: "ok" });
}

if (require.main === module)
  bootstrap().catch(() => {
    log.error({ operation: "api.start", code: "BOOTSTRAP_FAILED" });
    process.exit(1);
  });
